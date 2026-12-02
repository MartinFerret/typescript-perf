import { realpathSync } from "node:fs";
import path from "node:path";
import { isSolution, showConfig, type EffectiveConfig } from "./detect.js";
import { configDiagnostics, parseBuildOutput, parseDiagnostics, parseErrors, type RunMetrics } from "./parse.js";
import { compilerFailure, run } from "./runner.js";
import { counterSpread, spreadPct, stat } from "./stats.js";
import { makeTempCopy } from "./tempcopy.js";
import type { CompilerInfo, Measurement, ProjectMetrics, Stat } from "./types.js";

export interface MeasureOptions {
  compiler: CompilerInfo;
  cwd: string;
  /** tsconfig path relative to cwd. */
  project: string;
  /** Measured runs (default 3). */
  runs?: number;
  /** Run once first and discard it (default true). */
  warmup?: boolean;
  /** Extra compiler flags, e.g. ["--skipLibCheck"] to verify a fix. */
  flags?: string[];
  /** Resolved config, if the caller already has it. */
  config?: EffectiveConfig;
  /** Force project (tsc -p) or build (tsc -b) mode. */
  mode?: "project" | "build";
  onProgress?: (message: string) => void;
}

/** The compiler arguments of one measured `tsc -p` run. */
export function projectArgs(project: string, config: EffectiveConfig, flags: string[] = []): string[] {
  const args = ["-p", project, "--noEmit", "--extendedDiagnostics", "--pretty", "false"];
  // Projects like Next.js enable incremental builds; their cache would make runs 2+ artificially fast.
  // Composite projects cannot turn it off, and are measured in build mode instead.
  if (config.compilerOptions.incremental === true && config.compilerOptions.composite !== true) args.push("--incremental", "false");
  return [...args, ...flags];
}

/** Run the type-checker N times with --extendedDiagnostics and summarize. */
export async function measure(o: MeasureOptions): Promise<Measurement> {
  const config = o.config ?? (await showConfig(o.compiler, o.cwd, o.project));
  const mode = o.mode ?? (isSolution(config) || config.compilerOptions.composite === true ? "build" : "project");
  const m = mode === "build" ? await measureBuild(o, config) : await measureProject(o, config);
  m.warnings = measurementWarnings(m);
  return m;
}

async function measureProject(o: MeasureOptions, config: EffectiveConfig): Promise<Measurement> {
  const runs = o.runs ?? 3;
  const warmup = o.warmup ?? true;
  const args = projectArgs(o.project, config, o.flags);
  const samples: RunMetrics[] = [];
  let diagnostics: string[] = [];
  const total = runs + (warmup ? 1 : 0);
  for (let i = 0; i < total; i++) {
    const isWarmup = warmup && i === 0;
    o.onProgress?.(isWarmup ? "warm-up run" : `run ${samples.length + 1}/${runs}`);
    const r = await run(o.compiler.bin, args, { cwd: o.cwd });
    const m = parseDiagnostics(r.output);
    if (m.checkTimeMs === undefined) {
      throw compilerFailure("Could not read the compiler's diagnostics", r);
    }
    if (isWarmup) continue;
    samples.push(m);
    diagnostics = parseErrors(r.output);
  }
  const metrics = summarize(o.project, samples);
  return {
    compiler: o.compiler,
    project: o.project,
    cwd: o.cwd,
    mode: "project",
    runs,
    warmup,
    flags: o.flags ?? [],
    total: metrics,
    stability: stability([metrics]),
    diagnostics,
    warnings: [],
  };
}

/**
 * Project references: `tsc -b --force --verbose` in a temporary copy (it emits,
 * and the copy keeps the project untouched), one block of numbers per project.
 */
async function measureBuild(o: MeasureOptions, _config: EffectiveConfig): Promise<Measurement> {
  const runs = o.runs ?? 3;
  const warmup = o.warmup ?? true;
  const copy = makeTempCopy(o.cwd);
  try {
    const args = ["-b", o.project, "--force", "--verbose", "--extendedDiagnostics", "--pretty", "false", ...(o.flags ?? [])];
    const perRun: { project: string; metrics: RunMetrics }[][] = [];
    let diagnostics: string[] = [];
    const total = runs + (warmup ? 1 : 0);
    for (let i = 0; i < total; i++) {
      const isWarmup = warmup && i === 0;
      o.onProgress?.(isWarmup ? "warm-up build" : `build ${perRun.length + 1}/${runs}`);
      const r = await run(o.compiler.bin, args, { cwd: copy.dir });
      const blocks = parseBuildOutput(r.output).filter((b) => b.metrics.checkTimeMs !== undefined);
      if (!blocks.length) throw compilerFailure("Could not read the build diagnostics", r);
      if (isWarmup) continue;
      perRun.push(blocks);
      diagnostics = parseErrors(r.output);
    }
    const names = perRun[0].map((b) => relativeProject(copy.dir, b.project));
    const projects = names.map((name, idx) =>
      summarize(name, perRun.map((blocks) => blocks[idx]?.metrics).filter((m): m is RunMetrics => Boolean(m))),
    );
    const totals = perRun.map((blocks) => sumMetrics(blocks.map((b) => b.metrics)));
    const totalMetrics = summarize(o.project, totals);
    return {
      compiler: o.compiler,
      project: o.project,
      cwd: o.cwd,
      mode: "build",
      runs,
      warmup,
      flags: o.flags ?? [],
      total: totalMetrics,
      projects,
      stability: stability([totalMetrics]),
      diagnostics,
      warnings: [],
    };
  } finally {
    copy.dispose();
  }
}

/** Project path relative to the temp copy. TS 5/6 print realpaths (/private/var/... on macOS), sometimes lower-cased. */
function relativeProject(root: string, p: string): string {
  const abs = path.isAbsolute(p) ? p : path.join(root, p);
  let real = root;
  try {
    real = realpathSync.native(root);
  } catch {
    /* keep root */
  }
  for (const r of [root, real]) {
    if (abs.toLowerCase().startsWith((r + path.sep).toLowerCase())) return abs.slice(r.length + 1).replace(/\\/g, "/");
  }
  return path.relative(root, abs) || p;
}

function sumMetrics(ms: RunMetrics[]): RunMetrics {
  const sum = (k: keyof RunMetrics) => {
    const xs = ms.map((m) => m[k]).filter((v): v is number => typeof v === "number");
    return xs.length ? xs.reduce((a, b) => a + b, 0) : undefined;
  };
  return {
    checkTimeMs: sum("checkTimeMs"),
    totalTimeMs: sum("totalTimeMs"),
    memoryMB: ms.reduce((a, m) => Math.max(a, m.memoryMB ?? 0), 0) || undefined,
    files: sum("files"),
    lines: sum("lines"),
    types: sum("types"),
    instantiations: sum("instantiations"),
    symbols: sum("symbols"),
    raw: {},
  };
}

function summarize(project: string, samples: RunMetrics[]): ProjectMetrics {
  const opt = (k: "totalTimeMs" | "memoryMB" | "files" | "types" | "instantiations" | "symbols"): Stat | undefined => {
    const xs = samples.map((s) => s[k]).filter((v): v is number => typeof v === "number");
    return xs.length === samples.length && xs.length ? stat(xs) : undefined;
  };
  return {
    project,
    checkTimeMs: stat(samples.map((s) => s.checkTimeMs ?? 0)),
    totalTimeMs: opt("totalTimeMs"),
    memoryMB: opt("memoryMB"),
    files: opt("files"),
    lines: samples[0]?.lines,
    types: opt("types"),
    instantiations: opt("instantiations"),
    symbols: opt("symbols"),
  };
}

function stability(all: ProjectMetrics[]): Measurement["stability"] {
  let varies = false;
  let counterSpreadPct = 0;
  for (const m of all) {
    for (const s of [m.types, m.instantiations, m.symbols, m.files]) {
      if (!s) continue;
      if (s.min !== s.max) varies = true;
      counterSpreadPct = Math.max(counterSpreadPct, counterSpread(s));
    }
  }
  return {
    counters: varies ? "varies" : "identical",
    counterSpreadPct,
    checkTimeSpreadPct: spreadPct(all[0].checkTimeMs),
  };
}

/** What makes a measurement not mean what it seems to. */
export function measurementWarnings(m: Measurement): string[] {
  const w: string[] = [];
  const config = configDiagnostics(m.diagnostics);
  if (config.length && (m.total.instantiations?.median ?? 0) === 0 && m.total.checkTimeMs.median < 1) {
    w.push(`The compiler stopped on ${config.length} tsconfig error${config.length > 1 ? "s" : ""} (${[...new Set(config.map((c) => c.code))].join(", ")}) before type-checking: these numbers do not measure your code. Fix the tsconfig first.`);
  } else if (m.total.checkTimeMs.median === 0 && (m.total.files?.median ?? 0) > 0) {
    w.push("The compiler reported no check time: nothing was type-checked.");
  }
  return w;
}
