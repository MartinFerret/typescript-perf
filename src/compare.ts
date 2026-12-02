import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { showConfig } from "./detect.js";
import { measure } from "./measure.js";
import { runCommand } from "./runner.js";
import { counterSpread, pctChange, round, stat } from "./stats.js";
import { evaluateThresholds, parseThresholds } from "./thresholds.js";
import { traceProject, type TraceBundle } from "./why.js";
import type { Comparison, CompilerInfo, DeclarationDelta, DeltaMetric, Measurement, MetricDelta, Report, SnapshotInfo, Stat } from "./types.js";

export interface CompareOptions {
  compiler: CompilerInfo;
  cwd: string;
  project: string;
  /** Git ref to compare against, e.g. origin/main. */
  ref: string;
  runs?: number;
  warmup?: boolean;
  /** Attribute the instantiation delta to declarations (one trace per side). */
  why?: boolean;
  /** e.g. ["instantiations:5%", "instantiations:+2000", "checkTimeMs:10%"]: deltas above these make `failures` non-empty. */
  failOn?: string[];
  onProgress?: (m: string) => void;
}

export async function git(cwd: string, args: string[]): Promise<string> {
  const r = await runCommand("git", args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.output.trim()}`);
  return r.output.trim();
}

/** Link every node_modules folder of the current tree into the worktree, so both sides resolve the same packages. */
function linkNodeModules(from: string, to: string, depth = 0): void {
  if (depth > 4) return;
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === ".git") continue;
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.name === "node_modules") {
      if (!existsSync(dst)) symlinkSync(src, dst, "dir");
    } else if (existsSync(dst) && !e.name.startsWith(".")) {
      linkNodeModules(src, dst, depth + 1);
    }
  }
}

const METRICS: { metric: DeltaMetric; pick: (m: Measurement) => Stat | undefined }[] = [
  { metric: "checkTimeMs", pick: (m) => m.total.checkTimeMs },
  { metric: "totalTimeMs", pick: (m) => m.total.totalTimeMs },
  { metric: "memoryMB", pick: (m) => m.total.memoryMB },
  { metric: "types", pick: (m) => m.total.types },
  { metric: "instantiations", pick: (m) => m.total.instantiations },
  { metric: "symbols", pick: (m) => m.total.symbols },
  { metric: "files", pick: (m) => m.total.files },
];

const deltasOf = (base: Measurement, head: Measurement): MetricDelta[] =>
  METRICS.flatMap(({ metric, pick }) => {
    const b = pick(base);
    const h = pick(head);
    return b && h ? [delta(metric, b, h)] : [];
  });

/**
 * Check out `ref` in a temporary git worktree, with the working tree's node_modules
 * linked in, and run `fn` in the matching directory. The worktree is always removed.
 */
export async function withWorktree<T>(cwd: string, ref: string, fn: (baseCwd: string, sha: string) => Promise<T>): Promise<T> {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"]);
  const sha = await git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`]);
  const rel = path.relative(top, cwd);
  const wtRoot = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-base-"));
  const wt = path.join(wtRoot, "tree");
  await git(cwd, ["worktree", "add", "--detach", wt, sha]);
  try {
    linkNodeModules(top, wt);
    return await fn(path.join(wt, rel), sha);
  } finally {
    await git(cwd, ["worktree", "remove", "--force", wt]).catch(() => undefined);
    rmSync(wtRoot, { recursive: true, force: true });
  }
}

type Declaration = { name: string; file: string; line: number; count: number };

/** Types created per declaration, from a trace. Several entries can name the same declaration (the alias and its anonymous parts): they are summed. */
export function declarationCounts(types: TraceBundle["types"]): Declaration[] {
  const m = new Map<string, Declaration>();
  for (const h of types.hotSpots) {
    const k = `${h.name}\u0000${h.file}`;
    const e = m.get(k);
    if (e) e.count += h.count;
    else m.set(k, { name: h.name, file: h.file, line: h.line, count: h.count });
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

/**
 * Which declarations created more or fewer types. When a side's list was cut
 * (`cutoff`: every declaration left out created at most that many types), a
 * declaration missing from it is only reported when the other side is above the
 * cutoff, and is then counted from 0: off by the cutoff at most.
 */
export function attribute(base: Declaration[], head: Declaration[], cutoff: { base?: number; head?: number } = {}): DeclarationDelta[] {
  const key = (d: Declaration) => `${d.name}\u0000${d.file}`;
  const bm = new Map(base.map((d) => [key(d), d]));
  const hm = new Map(head.map((d) => [key(d), d]));
  const out: DeclarationDelta[] = [];
  for (const k of new Set([...bm.keys(), ...hm.keys()])) {
    const b = bm.get(k);
    const h = hm.get(k);
    if (!b && cutoff.base !== undefined && h!.count <= cutoff.base) continue;
    if (!h && cutoff.head !== undefined && b!.count <= cutoff.head) continue;
    const any = (h ?? b)!;
    const d = { name: any.name, file: any.file, line: any.line, base: b?.count ?? 0, head: h?.count ?? 0, delta: (h?.count ?? 0) - (b?.count ?? 0) };
    if (d.delta !== 0) out.push(d);
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 15);
}

/** A delta is "within noise" when it is smaller than the spread measured on either side. */
export function delta(metric: DeltaMetric, base: Stat, head: Stat): MetricDelta {
  const d = head.median - base.median;
  const noise = { base: base.max - base.min, head: head.max - head.min };
  return {
    metric,
    base,
    head,
    delta: round(d, 2),
    deltaPct: pctChange(base.median, head.median),
    noise,
    withinNoise: Math.abs(d) <= Math.max(noise.base, noise.head),
  };
}

/**
 * The percentage rules of "--fail-on instantiations:5%,checkTimeMs:10%".
 * Kept for the 0.2 API: `parseThresholds` also returns the absolute rules (`metric:+2000`).
 */
export function parseFailOn(spec: string[]): { metric: DeltaMetric; pct: number }[] {
  return parseThresholds(spec).flatMap((t) => (t.pct !== undefined ? [{ metric: t.metric, pct: t.pct }] : []));
}

export async function compare(o: CompareOptions): Promise<Comparison> {
  const runs = o.runs ?? 3;
  const warmup = o.warmup ?? true;
  const thresholds = parseThresholds(o.failOn ?? []);
  const headSha = await git(o.cwd, ["rev-parse", "HEAD"]).catch(() => undefined);
  return withWorktree(o.cwd, o.ref, async (baseCwd, baseSha) => {
    const headConfig = await showConfig(o.compiler, o.cwd, o.project);
    const baseConfig = await showConfig(o.compiler, baseCwd, o.project);
    // Interleaved: base, head, base, head... so a slow-down of the machine hits both sides alike.
    const baseRuns: Measurement[] = [];
    const headRuns: Measurement[] = [];
    if (warmup) {
      o.onProgress?.("warm-up");
      await measure({ compiler: o.compiler, cwd: baseCwd, project: o.project, config: baseConfig, runs: 1, warmup: false });
      await measure({ compiler: o.compiler, cwd: o.cwd, project: o.project, config: headConfig, runs: 1, warmup: false });
    }
    // The order alternates (base-head, head-base, ...) so that running second, with a warmer
    // file cache, does not favour one side.
    const runBase = async (i: number) => {
      o.onProgress?.(`base run ${i + 1}/${runs}`);
      baseRuns.push(await measure({ compiler: o.compiler, cwd: baseCwd, project: o.project, config: baseConfig, runs: 1, warmup: false }));
    };
    const runHead = async (i: number) => {
      o.onProgress?.(`head run ${i + 1}/${runs}`);
      headRuns.push(await measure({ compiler: o.compiler, cwd: o.cwd, project: o.project, config: headConfig, runs: 1, warmup: false }));
    };
    for (let i = 0; i < runs; i++) {
      if (i % 2 === 0) {
        await runBase(i);
        await runHead(i);
      } else {
        await runHead(i);
        await runBase(i);
      }
    }
    const base = merge(baseRuns, runs, warmup);
    const head = merge(headRuns, runs, warmup);
    const deltas = deltasOf(base, head);
    let attribution: DeclarationDelta[] | undefined;
    if (o.why) {
      o.onProgress?.("tracing both sides");
      const [bt, ht] = [await traceProject({ compiler: o.compiler, cwd: baseCwd, project: o.project, config: baseConfig }), await traceProject({ compiler: o.compiler, cwd: o.cwd, project: o.project, config: headConfig })];
      try {
        attribution = attribute(declarationCounts(bt.types), declarationCounts(ht.types));
      } finally {
        bt.dispose();
        ht.dispose();
      }
    }
    const results = evaluateThresholds(thresholds, deltas);
    const failures = results.filter((r) => r.status === "fail").map((r) => r.message);
    return { source: "git" as const, baseRef: o.ref, baseSha, headSha, compiler: o.compiler, runs, deltas, base, head, attribution, failures, thresholds: results };
  });
}

export interface CompareSnapshotsOptions {
  /** How each snapshot is named in the report (its file name). */
  baseLabel?: string;
  headLabel?: string;
  failOn?: string[];
}

function snapshotMeasurement(r: Report, label: string): Measurement {
  if (!r || typeof r !== "object" || r.schema !== "typescript-perf/v1") throw new Error(`${label} is not a typescript-perf report (expected "schema": "typescript-perf/v1")`);
  const m = r.measurement ?? r.budget?.measurement;
  if (!m?.total?.checkTimeMs) throw new Error(`${label} has no measurement: write it with \`typescript-perf snapshot --out ${label}\``);
  return m;
}

/**
 * Compare two reports written by `snapshot` (any typescript-perf report with a
 * measurement works). No compiler runs. Counters are judged; timings are judged
 * only when both snapshots come from the same machine and CI run.
 */
export function compareSnapshots(baseReport: Report, headReport: Report, o: CompareSnapshotsOptions = {}): Comparison {
  const baseLabel = o.baseLabel ?? "base";
  const headLabel = o.headLabel ?? "head";
  const base = snapshotMeasurement(baseReport, baseLabel);
  const head = snapshotMeasurement(headReport, headLabel);
  const thresholds = parseThresholds(o.failOn ?? []);
  const warnings: string[] = [];
  let skipAll: string | undefined;
  if (base.compiler.version !== head.compiler.version) {
    skipAll = `the base was measured with TypeScript ${base.compiler.version} and the head with ${head.compiler.version}`;
    warnings.push(`Different compilers: ${skipAll}. Counters depend on the compiler version, so no --fail-on limit was applied.`);
  } else if (base.mode !== head.mode || base.flags.join(" ") !== head.flags.join(" ")) {
    skipAll = "the two snapshots were not measured the same way";
    warnings.push(`The base was measured in ${base.mode} mode${base.flags.length ? ` with ${base.flags.join(" ")}` : ""}, the head in ${head.mode} mode${head.flags.length ? ` with ${head.flags.join(" ")}` : ""}: no --fail-on limit was applied.`);
  }
  // A side whose compiler stopped before type-checking (tsconfig errors) has counters that mean nothing.
  const unchecked = ([[baseLabel, base], [headLabel, head]] as const).filter(([, m]) => m.warnings.length).map(([label]) => label);
  if (unchecked.length && !skipAll) skipAll = `${unchecked.join(" and ")} did not type-check the project`;
  if (unchecked.length) warnings.push(`No --fail-on limit was applied: ${unchecked.join(" and ")} did not type-check the project (see below).`);
  if (base.project !== head.project) warnings.push(`The snapshots measure different tsconfig files: ${base.project} and ${head.project}.`);
  for (const [label, m] of [[baseLabel, base], [headLabel, head]] as const) for (const w of m.warnings) warnings.push(`${label}: ${w}`);
  const bs: SnapshotInfo | undefined = baseReport.snapshot;
  const hs: SnapshotInfo | undefined = headReport.snapshot;
  const timesComparable = Boolean(bs?.session && bs.session === hs?.session);
  const skipTimes = timesComparable ? undefined : "the two snapshots were measured on different machines or CI runs";
  if (!timesComparable) warnings.push("Timings and memory come from different machines or CI runs: they are shown for information and are not judged. Types, instantiations and symbols do not depend on the machine.");
  const deltas = deltasOf(base, head);
  const attribution =
    bs?.declarations && hs?.declarations ? attribute(bs.declarations, hs.declarations, { base: bs.declarationsCutoff, head: hs.declarationsCutoff }) : undefined;
  const results = evaluateThresholds(thresholds, deltas, { skipAll, skipTimes });
  const failures = results.filter((r) => r.status === "fail").map((r) => r.message);
  return {
    source: "snapshots",
    baseRef: baseLabel,
    baseSha: bs?.sha ?? "",
    headRef: headLabel,
    headSha: hs?.sha,
    compiler: head.compiler,
    runs: head.runs,
    deltas,
    base,
    head,
    attribution,
    failures,
    thresholds: results,
    warnings,
    timesComparable,
  };
}

/** Merge single-run measurements (interleaved) into one measurement per side. */
function merge(ms: Measurement[], runs: number, warmup: boolean): Measurement {
  const first = ms[0];
  const col = (pick: (m: Measurement) => Stat | undefined) => {
    const xs = ms.map((m) => pick(m)?.median).filter((v): v is number => typeof v === "number");
    return xs.length === ms.length ? stat(xs) : undefined;
  };
  const total = {
    project: first.total.project,
    checkTimeMs: col((m) => m.total.checkTimeMs)!,
    totalTimeMs: col((m) => m.total.totalTimeMs),
    memoryMB: col((m) => m.total.memoryMB),
    files: col((m) => m.total.files),
    lines: first.total.lines,
    types: col((m) => m.total.types),
    instantiations: col((m) => m.total.instantiations),
    symbols: col((m) => m.total.symbols),
  };
  const counters = [total.types, total.instantiations, total.symbols, total.files].filter((s): s is Stat => Boolean(s));
  const varies = counters.some((s) => s.min !== s.max);
  return {
    ...first,
    runs,
    warmup,
    total,
    stability: {
      counters: varies ? "varies" : "identical",
      counterSpreadPct: Math.max(0, ...counters.map(counterSpread)),
      checkTimeSpreadPct: total.checkTimeMs.median ? round(((total.checkTimeMs.max - total.checkTimeMs.min) / total.checkTimeMs.median) * 100, 2) : 0,
    },
  };
}
