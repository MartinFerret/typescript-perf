import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { docsUrl, LAB_EXPERIMENTS, labUrl } from "./constants.js";
import { dedupeCommand, detectPackageManager, type EffectiveConfig } from "./detect.js";
import { barrelGroups, duplicatePackages, implicitTypeLibraries, lineCount, ownSources, strayFiles, usedTypeLibraries } from "./explain.js";
import { measure } from "./measure.js";
import { parseDiagnostics, sameDiagnostics, type ExplainedFile } from "./parse.js";
import { run } from "./runner.js";
import { clearlyLower, pctChange, round } from "./stats.js";
import { makeTempDir } from "./tempcopy.js";
import type { AnalyzeTraceResult, TraceSummary } from "./trace.js";
import { duplicateFromAnalyzeTrace } from "./trace.js";
import type { Check, CompilerCapabilities, CompilerInfo, Finding, FindingId, Measurement, Severity, Stat, Verification } from "./types.js";

export interface FindingContext {
  compiler: CompilerInfo;
  caps: CompilerCapabilities;
  cwd: string;
  project: string;
  config: EffectiveConfig;
  base: Measurement;
  explain: ExplainedFile[];
  /** From one --generateTrace run, when traces are enabled. */
  trace?: { summary: TraceSummary; analyze: AnalyzeTraceResult };
  onProgress?: (message: string) => void;
}

const ms = (n: number) => (n >= 1000 ? `${round(n / 1000, 2)} s` : `${round(n)} ms`);
const range = (s: Stat) => (s.min === s.max ? `${ms(s.median)} (identical in ${s.values.length} runs)` : `${ms(s.median)} (${ms(s.min)} to ${ms(s.max)})`);
const severityFor = (gainPct: number): Severity => (gainPct >= 40 ? "high" : gainPct >= 15 ? "medium" : "low");
const passed = (id: FindingId, detail: string): Check => ({ id, status: "passed", detail });
const na = (id: FindingId, detail: string): Check => ({ id, status: "not-applicable", detail });
const BUILD_MODE = "the project is measured with tsc -b (project references): this check needs a single program";
const lab = (id: FindingId) => (LAB_EXPERIMENTS[id] ? labUrl(LAB_EXPERIMENTS[id]!) : undefined);

/**
 * Re-measure with a fix applied and decide: "verified" needs a gain outside the
 * noise (every run faster than every baseline run) and byte-identical diagnostics.
 */
function verdict(base: Measurement, after: Measurement, method: string): { gainPct: number; verification: Verification } {
  const gainPct = -pctChange(base.total.checkTimeMs.median, after.total.checkTimeMs.median);
  const identical = sameDiagnostics(base.diagnostics, after.diagnostics);
  const faster = clearlyLower(after.total.checkTimeMs, base.total.checkTimeMs);
  const common = { method, before: { checkTimeMs: base.total.checkTimeMs }, after: { checkTimeMs: after.total.checkTimeMs }, diagnosticsIdentical: identical };
  if (!identical) {
    const added = after.diagnostics.filter((d) => !base.diagnostics.includes(d)).length;
    const removed = base.diagnostics.filter((d) => !after.diagnostics.includes(d)).length;
    return { gainPct, verification: { status: "rejected", detail: `the compiler's diagnostics change (${removed} disappear, ${added} appear): the fix would hide or create errors`, ...common } };
  }
  if (!faster) {
    return { gainPct, verification: { status: "rejected", detail: "no gain outside the run-to-run noise", ...common } };
  }
  return { gainPct, verification: { status: "verified", detail: `measured ${gainPct}% faster, same diagnostics byte for byte`, ...common } };
}

/** skipLibCheck: verified by re-measuring with the flag. Never on projects whose own sources are .d.ts files. */
async function skipLibCheck(x: FindingContext): Promise<Finding | Check> {
  // An explicit "skipLibCheck": false is a decision (type-fest sets it on purpose): never second-guess it.
  if (x.config.compilerOptions.skipLibCheck === true) return passed("skip-lib-check", "Enabled in your tsconfig (skipLibCheck: true)");
  if (x.config.compilerOptions.skipLibCheck === false) return na("skip-lib-check", "Turned off on purpose in your tsconfig (skipLibCheck: false)");
  if (x.base.mode !== "project") return na("skip-lib-check", BUILD_MODE);
  // A type library (type-fest...) ships its sources as .d.ts: skipLibCheck would stop checking the library itself.
  const own = ownSources(x.explain, strayFiles(x.explain, x.config, x.cwd, x.project).map((s) => s.file));
  // More than a handful of .d.ts files of its own (beyond next-env.d.ts and a globals file) means the
  // project ships declarations: skipLibCheck would stop checking its own sources.
  if (own.declarations.length > 5 && own.declarations.length / Math.max(1, own.all.length) >= 0.2) {
    return na("skip-lib-check", `the project ships ${own.declarations.length} .d.ts files of its own: they must stay checked`);
  }
  x.onProgress?.("verifying skipLibCheck");
  const after = await measure({ compiler: x.compiler, cwd: x.cwd, project: x.project, config: x.config, runs: x.base.runs, warmup: x.base.warmup, flags: ["--skipLibCheck"] });
  const { gainPct, verification } = verdict(x.base, after, "--skipLibCheck on the command line (same effect as the tsconfig option, nothing written)");
  if (verification.detail.startsWith("no gain")) return passed("skip-lib-check", "skipping declaration files gives no gain outside the noise");
  if (gainPct < 10) return passed("skip-lib-check", `checking declaration files costs ${gainPct}% of check time, under the 10% threshold`);
  const dts = x.explain.filter((f) => /\.d\.[cm]?ts$/.test(f.file)).length;
  return {
    id: "skip-lib-check",
    severity: verification.status === "rejected" ? "low" : severityFor(gainPct),
    title: "Declaration files are type-checked on every run",
    evidence: [
      `Check time ${range(x.base.total.checkTimeMs)} with declaration files checked`,
      `Check time ${range(after.total.checkTimeMs)} with --skipLibCheck (${gainPct}% less)`,
      own.declarations.length
        ? `${dts} declaration files (.d.ts) in the program; ${own.declarations.length} of them are yours (${own.declarations.slice(0, 3).join(", ")}${own.declarations.length > 3 ? ", …" : ""}) and would no longer be checked either`
        : `${dts} declaration files (.d.ts) in the program, none of them the project's own sources`,
    ],
    why: "Without skipLibCheck, the compiler re-checks every declaration file it loads, including libraries you don't own and can't fix.",
    fix: `Set "skipLibCheck": true in ${x.project}`,
    patch: { compilerOptions: { skipLibCheck: true } },
    verification,
    docs: docsUrl("skip-lib-check"),
  };
}

/** Implicit @types: TypeScript 5 and earlier load every installed @types package unless "types" is set. */
async function implicitTypes(x: FindingContext): Promise<Finding | Check> {
  // TypeScript 6 changed the default of "types" to [], so implicit inclusion only happens up to 5.
  if (x.compiler.major >= 6) return na("implicit-types", `TypeScript ${x.compiler.major} no longer includes @types packages implicitly`);
  if (Array.isArray(x.config.compilerOptions.types)) return passed("implicit-types", 'The "types" list is set in your tsconfig');
  const libs = implicitTypeLibraries(x.explain);
  if (libs.length < 2) return passed("implicit-types", libs.length ? `Only 1 unused @types package (${libs[0]})` : "No unused @types package is loaded");
  // Try the fix: keep only the @types packages the program uses, and compare.
  const keep = usedTypeLibraries(x.explain);
  let verification: Verification = { status: "suggested", detail: "no @types package is used by the program, so the fix could not be tried on the command line: check that the project still compiles after the change" };
  let gainPct = 0;
  if (keep.length) {
    x.onProgress?.("verifying the types list");
    const after = await measure({ compiler: x.compiler, cwd: x.cwd, project: x.project, config: x.config, runs: x.base.runs, warmup: x.base.warmup, flags: ["--types", keep.join(",")] });
    ({ gainPct, verification } = verdict(x.base, after, `--types ${keep.join(",")} on the command line (nothing written)`));
    if (verification.status === "rejected" && verification.detail.startsWith("no gain")) {
      return passed("implicit-types", `${libs.length} unused @types packages are loaded, but removing them gives no measurable gain`);
    }
  }
  const files = x.explain.filter((f) => f.reasons.some((r) => r.kind === "implicit-types")).map((f) => f.file);
  const time = x.trace ? x.trace.summary.fileTimes.filter((t) => files.includes(t.file)).reduce((a, t) => a + t.checkMs, 0) : undefined;
  return {
    id: "implicit-types",
    severity: verification.status === "verified" ? severityFor(gainPct) : "low",
    title: `${libs.length} @types packages are loaded without being used`,
    evidence: [
      `--explainFiles: "Entry point for implicit type library" for ${libs.slice(0, 8).join(", ")}${libs.length > 8 ? `, and ${libs.length - 8} more` : ""}`,
      ...(time !== undefined && time >= 1 ? [`${ms(time)} spent checking their entry files (trace)`] : []),
      ...(verification.before && verification.after
        ? [`Check time ${range(verification.before.checkTimeMs)} as configured`, `Check time ${range(verification.after.checkTimeMs)} with "types": [${keep.map((k) => `"${k}"`).join(", ")}] (${gainPct}% less)`]
        : []),
      ...(keep.length ? [`Used by the program, so kept: ${keep.join(", ")}`] : []),
    ],
    why: 'When "types" is not set, TypeScript 5 and earlier include every @types package in node_modules, even those the project never uses.',
    fix: keep.length ? `Set "types" to the ${keep.length} package${keep.length > 1 ? "s" : ""} the program uses, in ${x.project}` : `Set "types": [] in ${x.project}`,
    patch: { compilerOptions: { types: keep } },
    verification,
    docs: docsUrl("implicit-types"),
  };
}

/** Build output in the program: verified by re-measuring with a temporary tsconfig that excludes it. */
async function stray(x: FindingContext): Promise<Finding | Check> {
  if (x.base.mode !== "project") return na("stray-files", BUILD_MODE);
  const stray = strayFiles(x.explain, x.config, x.cwd, x.project);
  if (!stray.length) return passed("stray-files", "no build output (outDir, dist, build...) is part of the program");
  const dirs = [...new Set(stray.map((s) => s.dir))];
  const base = path.dirname(path.resolve(x.cwd, x.project));
  const defaults = ["node_modules", "bower_components", "jspm_packages"].map((d) => path.join(base, d));
  const original = (x.config.exclude ?? []).map((e) => path.resolve(base, e));
  const outDir = typeof x.config.compilerOptions.outDir === "string" ? [path.resolve(base, x.config.compilerOptions.outDir)] : [];
  const temp = makeTempDir("stray");
  let verification: Verification = { status: "suggested", detail: "re-run typescript-perf after updating exclude" };
  let gainPct = 0;
  try {
    const tmpConfig = path.join(temp.dir, "tsconfig.json");
    writeFileSync(tmpConfig, JSON.stringify({ extends: path.resolve(x.cwd, x.project), exclude: [...new Set([...(x.config.exclude ? original : defaults), ...outDir, ...dirs.map((d) => path.resolve(x.cwd, d))])] }, null, 2));
    x.onProgress?.("verifying the exclude change");
    const after = await measure({ compiler: x.compiler, cwd: x.cwd, project: path.relative(x.cwd, tmpConfig), config: x.config, runs: x.base.runs, warmup: x.base.warmup });
    const v = verdict(x.base, after, `temporary tsconfig extending ${x.project} with these folders excluded`);
    gainPct = v.gainPct;
    verification = v.verification;
  } catch (e) {
    verification = { status: "suggested", detail: `could not verify: ${(e as Error).message.split("\n")[0]}` };
  } finally {
    temp.dispose();
  }
  if (verification.status === "rejected" && verification.detail.startsWith("no gain")) {
    return passed("stray-files", `${stray.length} build output file${stray.length > 1 ? "s are" : " is"} in the program, but excluding them gives no measurable gain`);
  }
  return {
    id: "stray-files",
    severity: verification.status === "verified" ? severityFor(gainPct) : "low",
    title: `${stray.length} build output file${stray.length > 1 ? "s are" : " is"} part of the program`,
    evidence: [
      `Matched by "include" in ${dirs.join(", ")}: ${stray.slice(0, 3).map((s) => s.file).join(", ")}${stray.length > 3 ? ", …" : ""}`,
      ...(verification.after ? [`Check time ${range(verification.before!.checkTimeMs)} → ${range(verification.after.checkTimeMs)} without them`] : []),
    ],
    why: "Files from build folders are generated from your sources: checking them again costs time and can report the same error twice.",
    fix: `Add ${dirs.map((d) => `"${d}"`).join(", ")} to "exclude" in ${x.project}`,
    where: stray.slice(0, 20).map((s) => ({ file: s.file })),
    patch: { exclude: dirs },
    verification,
    docs: docsUrl("stray-files"),
    lab: lab("stray-files"),
  };
}

/** Files that are in the program only because a barrel re-exports them, with their check time from the trace. */
function barrels(x: FindingContext): Finding | Check {
  if (!x.trace) return na("barrel-imports", "needs the trace (skipped with --no-trace)");
  const groups = barrelGroups(x.explain, x.cwd);
  if (!groups.length) return passed("barrel-imports", "no file is loaded only through a barrel re-export");
  const timeOf = new Map(x.trace.summary.fileTimes.map((t) => [t.file, t.checkMs]));
  const total = x.trace.summary.totalCheckMs || 1;
  const scored = groups
    .map((g) => ({ ...g, ms: g.files.reduce((a, f) => a + (timeOf.get(f) ?? 0), 0), lines: g.files.reduce((a, f) => a + lineCount(f, x.cwd), 0) }))
    .filter((g) => g.files.length >= 5 && g.ms >= 20 && g.ms / total >= 0.03);
  if (!scored.length) return passed("barrel-imports", "barrels bring files in, but their check time is small (under 20 ms or 3%)");
  const top = scored[0];
  const allMs = scored.reduce((a, g) => a + g.ms, 0);
  return {
    id: "barrel-imports",
    severity: allMs / total >= 0.2 ? "medium" : "low",
    title: `${scored.reduce((a, g) => a + g.files.length, 0)} files are loaded only through barrel re-exports`,
    evidence: scored.slice(0, 5).map((g) => `${g.barrel} pulls in ${g.files.length} files (${g.lines.toLocaleString("en-US")} lines), ${ms(g.ms)} of check time (trace${x.trace!.summary.checkers > 1 ? `, summed over ${x.trace!.summary.checkers} parallel checkers` : ""}), imported by ${g.importers.slice(0, 3).join(", ") || "nothing else"}`),
    why: "A barrel (index file of re-exports) makes the compiler load and check every module it re-exports, even when the importer uses one of them.",
    fix: `Import from the modules directly instead of ${top.barrel}, or split the barrel so each entry point only re-exports what is used together`,
    where: scored.map((g) => ({ file: g.barrel })),
    verification: { status: "suggested", detail: `${round((allMs / total) * 100)}% of this program's check time is spent on these files; the gain depends on which imports you change` },
    docs: docsUrl("barrel-imports"),
  };
}

/** Packages loaded from more than one place (packageId from --explainFiles, plus analyze-trace when it reports any). */
function duplicates(x: FindingContext): Finding | Check {
  const found = duplicatePackages(x.explain);
  for (const d of x.trace?.analyze.duplicatePackages ?? []) {
    if (!found.some((f) => f.name === d.name)) found.push(duplicateFromAnalyzeTrace(d, x.cwd));
  }
  if (!found.length) return passed("duplicate-packages", "every package is loaded once");
  const timeOf = x.trace ? new Map(x.trace.summary.fileTimes.map((t) => [t.file, t.checkMs])) : undefined;
  for (const d of found) {
    if (!timeOf) continue;
    let total = 0;
    for (const [file, t] of timeOf) if (d.instances.some((i) => file.replace(/\\/g, "/").startsWith(`${i.path.replace(/\\/g, "/")}/`))) total += t;
    d.checkMs = round(total, 1);
  }
  const pm = detectPackageManager(x.cwd);
  const files = found.reduce((a, d) => a + d.instances.reduce((b, i) => b + i.files, 0), 0);
  return {
    id: "duplicate-packages",
    severity: found.length >= 3 ? "medium" : "low",
    title: `${found.length} package${found.length > 1 ? "s are" : " is"} loaded more than once`,
    evidence: found.slice(0, 6).map((d) => `${d.name}: ${d.instances.map((i) => `${i.version ?? "?"} at ${i.path} (${i.files} file${i.files === 1 ? "" : "s"})`).join(", ")}${d.checkMs !== undefined ? `, ${ms(d.checkMs)} of check time (trace)` : ""}`),
    why: "Each copy of a package is parsed, bound and checked separately, and their types are not interchangeable, which can also cause confusing errors.",
    fix: `Run \`${dedupeCommand(pm)}\`, or align the versions that depend on ${found[0].name}`,
    patch: { command: dedupeCommand(pm) },
    verification: { status: "suggested", detail: `${files} files come from duplicated packages (${found.map((d) => d.source).includes("analyze-trace") ? "--explainFiles and analyze-trace" : "--explainFiles"}); dedupe changes node_modules, so typescript-perf does not apply it` },
    docs: docsUrl("duplicate-packages"),
  };
}

/** Declaration emit: measured emit time, and the largest inferred types written to .d.ts files. */
async function explicitReturnTypes(x: FindingContext): Promise<Finding | Check> {
  const o = x.config.compilerOptions;
  if (x.base.mode !== "project") return na("explicit-return-types", BUILD_MODE);
  if (!(o.declaration === true || o.composite === true)) return na("explicit-return-types", "declaration emit is off");
  const out = makeTempDir("emit");
  try {
    x.onProgress?.("measuring declaration emit");
    const args = ["-p", x.project, "--noEmit", "false", "--declaration", "--emitDeclarationOnly", "--outDir", out.dir, "--declarationDir", out.dir, "--extendedDiagnostics", "--pretty", "false"];
    if (o.incremental === true || o.composite === true) args.push("--incremental", "false", "--composite", "false");
    const r = await run(x.compiler.bin, args, { cwd: x.cwd });
    const m = parseDiagnostics(r.output);
    if (m.emitTimeMs === undefined || m.checkTimeMs === undefined) return na("explicit-return-types", "the compiler did not report the emit time");
    const emitted = walk(out.dir).filter((f) => f.endsWith(".d.ts"));
    const big = emitted
      .map((f) => {
        const text = readFileSync(f, "utf8");
        const longest = text.split("\n").reduce((a, l) => (l.length > a.length ? l : a), "");
        return { file: path.relative(out.dir, f), bytes: statSync(f).size, longest: longest.length, name: longest.match(/export declare (?:const|function|let|var|class) (\w+)/)?.[1] };
      })
      .sort((a, b) => b.longest - a.longest);
    const ratio = m.emitTimeMs / Math.max(1, m.checkTimeMs);
    const huge = big.filter((b) => b.longest >= 2000);
    if (m.emitTimeMs < 50 || ratio < 0.2 || !huge.length) {
      return passed("explicit-return-types", `declaration emit takes ${ms(m.emitTimeMs)} (${Math.round(ratio * 100)}% of check time)${huge.length ? "" : ", no oversized inferred type"}`);
    }
    return {
      id: "explicit-return-types",
      severity: ratio >= 0.5 ? "medium" : "low",
      title: "Declaration emit writes out huge inferred types",
      evidence: [
        `Emit time ${ms(m.emitTimeMs)} for ${ms(m.checkTimeMs)} of check time (declaration emit only, one run)`,
        ...huge.slice(0, 5).map((b) => `${b.file}: a ${b.longest.toLocaleString("en-US")}-character declaration${b.name ? ` (${b.name})` : ""}, ${Math.round(b.bytes / 1024)} KB file`),
      ],
      why: "Without an annotation, the compiler must print the full inferred type of each export into the .d.ts, and every consumer re-checks it.",
      fix: "Add explicit return types (or a named type) to the exported functions and constants listed above",
      where: huge.slice(0, 10).map((b) => ({ file: b.file })),
      verification: { status: "suggested", detail: "the right annotation depends on the intended public type: typescript-perf does not write it for you" },
      docs: docsUrl("explicit-return-types"),
    };
  } finally {
    out.dispose();
  }
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** TypeScript 7: try other --checkers values and keep one only if it is measurably faster on this machine. */
async function checkers(x: FindingContext): Promise<Finding | Check> {
  if (!x.caps.checkers) return na("checkers", "Needs TypeScript 7 (--checkers)");
  if (x.base.mode !== "project") return na("checkers", BUILD_MODE);
  if (x.config.compilerOptions.checkers !== undefined) return passed("checkers", 'The "checkers" option is set in your tsconfig');
  const cpus = os.cpus().length;
  const values = [2, 8, 16].filter((v) => v <= cpus);
  const tried: { value: number; m: Measurement }[] = [];
  for (const v of values) {
    x.onProgress?.(`measuring --checkers ${v}`);
    tried.push({ value: v, m: await measure({ compiler: x.compiler, cwd: x.cwd, project: x.project, config: x.config, runs: x.base.runs, warmup: x.base.warmup, flags: ["--checkers", String(v)] }) });
  }
  const best = tried.sort((a, b) => a.m.total.checkTimeMs.median - b.m.total.checkTimeMs.median)[0];
  if (!best) return na("checkers", "not enough CPUs to try other values");
  const { gainPct, verification } = verdict(x.base, best.m, `--checkers ${best.value} on the command line`);
  if (verification.status !== "verified" || gainPct < 10) return passed("checkers", `the default is as fast as any other --checkers value on this machine (best: --checkers ${best.value})`);
  return {
    id: "checkers",
    severity: severityFor(gainPct),
    title: `--checkers ${best.value} checks this project ${gainPct}% faster on this machine`,
    evidence: [
      `Default: check time ${range(x.base.total.checkTimeMs)}`,
      ...tried.sort((a, b) => a.value - b.value).map((t) => `--checkers ${t.value}: check time ${range(t.m.total.checkTimeMs)}`),
      `${cpus} logical CPUs on this machine: measure again on your CI runners before relying on it there`,
    ],
    why: "TypeScript 7 checks files in parallel with a fixed number of checkers by default; on machines with more cores, more checkers can finish sooner, at the cost of more memory.",
    fix: `Pass --checkers ${best.value} (or set "checkers": ${best.value} in ${x.project}) on machines like this one`,
    patch: { compilerOptions: { checkers: best.value } },
    verification,
    docs: docsUrl("checkers"),
    lab: lab("checkers"),
  };
}

const isFinding = (r: Finding | Check): r is Finding => "evidence" in r;

/** Every check, with its outcome: the findings, and what is fine or does not apply. */
export async function runChecks(x: FindingContext): Promise<{ findings: Finding[]; checks: Check[] }> {
  const results: (Finding | Check)[] = [];
  results.push(await skipLibCheck(x));
  results.push(await implicitTypes(x));
  results.push(await stray(x));
  results.push(barrels(x));
  results.push(duplicates(x));
  results.push(await explicitReturnTypes(x));
  results.push(await checkers(x));
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  const findings = results.filter(isFinding).filter((f) => f.evidence.length > 0).sort((a, b) => order[a.severity] - order[b.severity]);
  const checks = results.map((r): Check => (isFinding(r) ? { id: r.id, status: "finding", detail: r.title } : r));
  return { findings, checks };
}

export async function findFindings(x: FindingContext): Promise<Finding[]> {
  return (await runChecks(x)).findings;
}
