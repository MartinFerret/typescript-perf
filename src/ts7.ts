import os from "node:os";
import { capabilities, showConfig } from "./detect.js";
import { measure } from "./measure.js";
import { configDiagnostics } from "./parse.js";
import { NOISE_WARN_PCT } from "./constants.js";
import { clearlyLower, fmtPct, round, spreadPct } from "./stats.js";

const mem = (n: number) => (n >= 1024 ? `${round(n / 1024, 1)} GB` : `${Math.round(n)} MB`);
import type { CompilerInfo, Measurement, Stat, Ts7Report } from "./types.js";

export interface Ts7Options {
  /** The project's current compiler (TypeScript 5 or 6). */
  from: CompilerInfo;
  /** A TypeScript 7 compiler. */
  to: CompilerInfo;
  cwd: string;
  project: string;
  runs?: number;
  warmup?: boolean;
  onProgress?: (m: string) => void;
}

const ms = (n: number) => (n >= 1000 ? `${round(n / 1000, 2)} s` : `${round(n)} ms`);

/** Strip what legitimately differs between compilers (nothing for now) so the diff shows real changes. */
const errorsOnly = (d: string[]) => d.filter((x) => !/^(\S*?tsconfig[^(]*\.json)?(\(\d+,\d+\))?:? ?error TS5\d{3}/.test(x));

/**
 * TypeScript 6 (or the project's current version) and 7 side by side: times,
 * memory, single-threaded vs default, --checkers values (if the installed 7 has
 * the flag), diagnostics, and the tsconfig options each compiler complains about.
 */
export async function ts7Report(o: Ts7Options): Promise<Ts7Report> {
  if (o.to.major < 7) throw new Error(`typescript-perf ts7 needs a TypeScript 7 compiler; ${o.to.bin} is ${o.to.version}`);
  const runs = o.runs ?? 3;
  const warmup = o.warmup ?? true;
  const fromConfig = await showConfig(o.from, o.cwd, o.project);
  o.onProgress?.(`TypeScript ${o.from.version}`);
  const fromM = await measure({ compiler: o.from, cwd: o.cwd, project: o.project, config: fromConfig, runs, warmup });
  o.onProgress?.(`TypeScript ${o.to.version}`);
  const toConfig = await showConfig(o.to, o.cwd, o.project);
  const toM = await measure({ compiler: o.to, cwd: o.cwd, project: o.project, config: toConfig, runs, warmup });
  const caps = await capabilities(o.to, o.cwd);
  let single: Measurement | undefined;
  const toChecked = toM.warnings.length === 0;
  if (caps.singleThreaded && toChecked) {
    o.onProgress?.(`TypeScript ${o.to.version}, single-threaded`);
    single = await measure({ compiler: o.to, cwd: o.cwd, project: o.project, config: toConfig, runs, warmup, flags: ["--singleThreaded"] });
  }
  let checkers: Ts7Report["checkers"];
  if (caps.checkers && toChecked) {
    checkers = [];
    for (const v of [2, 8].filter((n) => n <= os.cpus().length)) {
      o.onProgress?.(`TypeScript ${o.to.version}, --checkers ${v}`);
      const m = await measure({ compiler: o.to, cwd: o.cwd, project: o.project, config: toConfig, runs, warmup, flags: ["--checkers", String(v)] });
      checkers.push({ value: v, checkTimeMs: m.total.checkTimeMs, totalTimeMs: m.total.totalTimeMs });
    }
  }
  const fromErr = errorsOnly(fromM.diagnostics);
  const toErr = errorsOnly(toM.diagnostics);
  const added = toErr.filter((d) => !fromErr.includes(d));
  const removed = fromErr.filter((d) => !toErr.includes(d));
  // "target=ES5: has been removed. Please remove it from your configuration. (TS5108)"
  const describe = (c: { code: string; option: string; text: string }) =>
    `${c.option}: ${c.text.replace(/^.*?error TS\d+: /, "").replace(/^Option '[^']+' /, "")} (${c.code})`;
  const deprecated = [...new Set(configDiagnostics(fromM.diagnostics).map(describe))];
  const gone = [...new Set(configDiagnostics(toM.diagnostics).map(describe))];

  const summary: string[] = [];
  const a = fromM.total.checkTimeMs.median;
  const b = toM.total.checkTimeMs.median;
  // Both compilers still print statistics when the tsconfig has errors, but they check nothing.
  const fromBlocked = fromM.warnings.length > 0;
  const toBlocked = toM.warnings.length > 0 || (gone.length > 0 && b === 0);
  const blocked = fromBlocked || toBlocked;
  if (fromBlocked) summary.push(`TypeScript ${o.from.version} stopped before type-checking because of tsconfig errors (deprecated options are errors from TypeScript 6 on): its numbers do not measure your code.`);
  if (toBlocked) summary.push(`TypeScript ${o.to.version} stopped before type-checking because of the removed tsconfig options below: fix them first, the timings are not comparable yet.`);
  if (blocked) {
    /* no speed or memory comparison: one side did not type-check */
  } else if (b > 0) summary.push(`Check time: ${ms(a)} → ${ms(b)} (${round(a / b, 1)}× faster with TypeScript ${o.to.version}, median of ${runs} run${runs === 1 ? "" : "s"}).`);
  if (!blocked && b > 0) {
    summary.push(
      ...parallelismSummary({
        from: fromM.total.checkTimeMs,
        to: toM.total.checkTimeMs,
        single: single && !single.warnings.length ? single.total.checkTimeMs : undefined,
        checkers,
        cpus: os.cpus().length,
        fromVersion: o.from.version,
      }),
    );
  }
  const fm = fromM.total.memoryMB?.median;
  const tm = toM.total.memoryMB?.median;
  if (!blocked && fm && tm) summary.push(`Compiler-reported memory: ${mem(fm)} → ${mem(tm)}${tm > fm * 1.2 ? " (higher: check your CI runners' memory)" : ""}. Not comparable to RSS, and measured differently by each compiler.`);
  if (gone.length) summary.push(`${gone.length} tsconfig option${gone.length > 1 ? "s" : ""} to change before switching (TypeScript 7 rejects ${gone.length > 1 ? "them" : "it"}).`);
  if (added.length) summary.push(`${added.length} new error${added.length > 1 ? "s" : ""} with TypeScript 7 to fix before switching.`);
  else if (!gone.length) summary.push("No new errors with TypeScript 7.");
  if (removed.length) summary.push(`${removed.length} error${removed.length > 1 ? "s" : ""} reported by TypeScript ${o.from.version} no longer appear${removed.length > 1 ? "" : "s"} with 7.`);
  const warnings = spreadWarnings([
    { label: `TypeScript ${o.from.version}`, checkTimeMs: fromM.total.checkTimeMs, skip: fromBlocked },
    { label: `TypeScript ${o.to.version} (default)`, checkTimeMs: toM.total.checkTimeMs, skip: toBlocked },
    ...(single ? [{ label: `TypeScript ${o.to.version} single-threaded`, checkTimeMs: single.total.checkTimeMs, skip: single.warnings.length > 0 }] : []),
    ...(checkers ?? []).map((c) => ({ label: `TypeScript ${o.to.version} --checkers ${c.value}`, checkTimeMs: c.checkTimeMs })),
  ]);
  summary.push(...warnings);
  if (fromM.stability.counters === "identical" && toM.stability.counters === "varies") summary.push(`TypeScript 7's counters varied between runs (up to ${fmtPct(toM.stability.counterSpreadPct)}): use a tolerance in budgets.`);

  return {
    from: { compiler: o.from, measurement: fromM },
    to: { compiler: o.to, measurement: toM },
    singleThreaded: single,
    checkers,
    diagnostics: { added, removed },
    config: { deprecated, removed: gone },
    summary,
    warnings,
  };
}

export interface ParallelismInput {
  /** Check time of the current compiler. */
  from: Stat;
  /** TypeScript 7 with its default settings. */
  to: Stat;
  /** TypeScript 7 with --singleThreaded, when the compiler supports it. */
  single?: Stat;
  /** TypeScript 7 with each --checkers value tried. */
  checkers?: { value: number; checkTimeMs: Stat }[];
  cpus: number;
  fromVersion: string;
}

/**
 * How much of the TypeScript 7 speed-up comes from the native compiler and how
 * much from parallel checking, computed from the measurements. A difference
 * counts only when the run ranges do not overlap (the same noise rule as
 * everywhere else), so "parallel checking helps" is never assumed.
 */
export function parallelismSummary(p: ParallelismInput): string[] {
  const out: string[] = [];
  const a = p.from.median;
  const b = p.to.median;
  const cpus = `${p.cpus} CPU${p.cpus === 1 ? "" : "s"}`;
  if (p.single && p.single.median > 0 && b > 0) {
    const s = p.single.median;
    const native = round(a / s, 1);
    const parallel = round(s / b, 2);
    if (clearlyLower(p.to, p.single)) {
      out.push(`Single-threaded: ${ms(s)}. The native compiler alone is ${native}× faster, and parallel checking adds ${round(s / b, 1)}× on this machine (${cpus}).`);
    } else if (clearlyLower(p.single, p.to)) {
      out.push(`Single-threaded: ${ms(s)}, default: ${ms(b)}. All of the gain comes from the native compiler (${native}×): on this machine (${cpus}), parallel checking by default is slower than one thread (factor ${parallel}).`);
    } else {
      out.push(`Single-threaded: ${ms(s)}, default: ${ms(b)}. All of the gain comes from the native compiler (${native}×): on this machine (${cpus}), parallel checking by default brings nothing measurable (factor ${parallel}, within the run-to-run spread).`);
    }
  }
  const best = p.checkers?.slice().sort((x, y) => x.checkTimeMs.median - y.checkTimeMs.median)[0];
  if (best && clearlyLower(best.checkTimeMs, p.to)) {
    out.push(`--checkers ${best.value} is faster than the default on this machine: ${ms(best.checkTimeMs.median)} instead of ${ms(b)} (${round(a / best.checkTimeMs.median, 1)}× faster than TypeScript ${p.fromVersion}).`);
  }
  return out;
}

/**
 * One warning per measured condition whose check-time spread is above the
 * threshold, naming the condition and its spread, with what to do about it.
 */
export function spreadWarnings(conditions: { label: string; checkTimeMs: Stat; skip?: boolean }[], thresholdPct = NOISE_WARN_PCT): string[] {
  const out: string[] = [];
  for (const c of conditions) {
    if (c.skip || c.checkTimeMs.values.length < 2) continue;
    const spread = spreadPct(c.checkTimeMs);
    if (spread <= thresholdPct) continue;
    // Suggest more runs than were made: --runs 10 means nothing to someone who already ran 10.
    const runs = c.checkTimeMs.values.length;
    const more = Math.max(10, runs * 2);
    out.push(
      `Warning: check times of ${c.label} are spread by ${spread}% (${ms(c.checkTimeMs.min)} to ${ms(c.checkTimeMs.max)} over ${runs} runs, above the ${thresholdPct}% threshold), so its median is less reliable. Run more times (--runs ${more}) and close other applications.`,
    );
  }
  return out;
}
