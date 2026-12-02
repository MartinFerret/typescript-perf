import path from "node:path";
import { checkBudget as checkBudgetCore, initialBudget } from "./budget.js";
import { compare as compareCore, compareSnapshots, parseFailOn } from "./compare.js";
import { snapshot as snapshotCore } from "./snapshot.js";
import { DEFAULT_CI_FAIL_ON, evaluateThresholds, parseThresholds } from "./thresholds.js";
import { SCHEMA, VERSION } from "./constants.js";
import { capabilities, detectCompiler, environment, isSolution, resolveProject, showConfig } from "./detect.js";
import { explainFiles } from "./explain.js";
import { runChecks, type FindingContext } from "./findings.js";
import { measure as measureCore } from "./measure.js";
import { ts7Report as ts7Core } from "./ts7.js";
import { traceProject, why as whyCore } from "./why.js";
import type { BudgetConfig, BudgetReport, Command, Comparison, CompilerInfo, Measurement, Report, Ts7Report, WhyReport } from "./types.js";

export type * from "./types.js";
export { defineConfig, loadConfig, renderConfigFile } from "./config.js";
export { detectCompiler, findCompilers } from "./detect.js";
export { compareSnapshots, DEFAULT_CI_FAIL_ON, evaluateThresholds, initialBudget, parseFailOn, parseThresholds };
export { renderMarkdown } from "./markdown.js";
export { renderHtml } from "./html.js";
export { renderText } from "./report.js";
export { SCHEMA, VERSION };

export interface CommonOptions {
  /** Project directory (default: process.cwd()). */
  cwd?: string;
  /** tsconfig path, relative to cwd (default: tsconfig.json). */
  project?: string;
  /** Path to a tsc or tsgo binary. Default: the project's own compiler. */
  tsc?: string;
  /** Measured runs (default 3). */
  runs?: number;
  /** Discard a first warm-up run (default true). */
  warmup?: boolean;
  onProgress?: (message: string) => void;
}

interface Resolved {
  cwd: string;
  project: string;
  compiler: CompilerInfo;
}

function resolve(o: CommonOptions): Resolved {
  const cwd = path.resolve(o.cwd ?? process.cwd());
  return { cwd, project: resolveProject(cwd, o.project), compiler: detectCompiler(cwd, o.tsc) };
}

/** The envelope every command's JSON output shares. */
export function report(command: Command, body: Omit<Report, "schema" | "tool" | "command" | "environment">): Report {
  return { schema: SCHEMA, tool: { name: "typescript-perf", version: VERSION }, command, environment: environment(), ...body };
}

/** Measure the type-check: medians with min/max over N runs, from the compiler's own --extendedDiagnostics. */
export async function measure(o: CommonOptions & { flags?: string[] } = {}): Promise<Measurement> {
  const r = resolve(o);
  return measureCore({ ...r, runs: o.runs, warmup: o.warmup, flags: o.flags, onProgress: o.onProgress });
}

export interface AnalyzeOptions extends CommonOptions {
  /** Look for findings (default true). Each one is re-measured before being reported. */
  findings?: boolean;
  /** Generate one trace for trace-based findings (barrels). Default true. */
  trace?: boolean;
}

/** Measurement plus findings: what `typescript-perf` prints. */
export async function analyze(o: AnalyzeOptions = {}): Promise<Report> {
  const r = resolve(o);
  const config = await showConfig(r.compiler, r.cwd, r.project);
  o.onProgress?.(`measuring (${o.runs ?? 3} runs)`);
  const base = await measureCore({ ...r, config, runs: o.runs, warmup: o.warmup, onProgress: o.onProgress });
  // Nothing was type-checked (e.g. tsconfig errors): findings would compare zeros.
  if (o.findings === false || base.warnings.length) return report("analyze", { measurement: base, ...(o.findings === false ? {} : { findings: [] }) });
  const caps = await capabilities(r.compiler, r.cwd);
  o.onProgress?.("listing files");
  const explain = isSolution(config) || !caps.explainFiles ? [] : await explainFiles(r.compiler, r.cwd, r.project, config);
  let trace: FindingContext["trace"];
  if (o.trace !== false && caps.generateTrace) {
    const b = await traceProject({ ...r, config, explain, onProgress: o.onProgress }).catch(() => undefined);
    if (b) {
      trace = { summary: b.summary, analyze: b.analyze };
      b.dispose();
    }
  }
  const { findings, checks } = await runChecks({ ...r, caps, config, base, explain, trace, onProgress: o.onProgress });
  return report("analyze", { measurement: base, findings, checks });
}

/** Where the check time goes, from one --generateTrace run. */
export async function why(o: CommonOptions & { keepTrace?: boolean } = {}): Promise<WhyReport> {
  const r = resolve(o);
  return whyCore({ ...r, keepTrace: o.keepTrace, onProgress: o.onProgress });
}

/** Working tree vs a git ref, interleaved runs, deltas with their noise. */
export async function compare(o: CommonOptions & { ref: string; why?: boolean; failOn?: string[] }): Promise<Comparison> {
  const r = resolve(o);
  return compareCore({ ...r, ref: o.ref, runs: o.runs, warmup: o.warmup, why: o.why, failOn: o.failOn, onProgress: o.onProgress });
}

/**
 * Measure the project (or a git ref of it) and return a report to write to a file:
 * the input of `compareSnapshots`. With `why`, it also records the types created per declaration.
 */
export async function snapshot(o: CommonOptions & { ref?: string; why?: boolean } = {}): Promise<Report> {
  const r = resolve(o);
  const s = await snapshotCore({ ...r, runs: o.runs, warmup: o.warmup, ref: o.ref, why: o.why, onProgress: o.onProgress });
  return report("snapshot", s);
}

/** Check a measurement against a budget (no compiler run). */
export function checkBudget(measurement: Measurement, budget: BudgetConfig, configPath?: string): BudgetReport {
  return checkBudgetCore(measurement, budget, configPath);
}

/** The project's compiler vs a TypeScript 7 compiler (--tsc7, or @typescript/native-preview next to it). */
export async function ts7Report(o: CommonOptions & { tsc7?: string }): Promise<Ts7Report> {
  const r = resolve(o);
  let from = r.compiler;
  let to: CompilerInfo | undefined = o.tsc7 ? detectCompiler(r.cwd, o.tsc7) : undefined;
  if (!to) {
    const { findCompilers } = await import("./detect.js");
    const all = findCompilers(r.cwd);
    to = all.find((c) => c.major >= 7);
    const older = all.find((c) => c.major < 7);
    if (from.major >= 7 && older) from = older;
  }
  if (!to) throw new Error("No TypeScript 7 compiler found. Install @typescript/native-preview, or pass --tsc7 <path>.");
  if (from.major >= 7) throw new Error("The project's compiler is already TypeScript 7. Pass --tsc <path> to a TypeScript 5 or 6 compiler to compare with.");
  return ts7Core({ from, to, cwd: r.cwd, project: r.project, runs: o.runs, warmup: o.warmup, onProgress: o.onProgress });
}
