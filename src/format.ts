import { SPEED } from "./constants.js";
import { round } from "./stats.js";
import type { Comparison, MetricDelta, Stat } from "./types.js";

/* Number formatting shared by the terminal, Markdown and HTML outputs. */

export const time = (ms: number): string => (ms >= 1000 ? `${round(ms / 1000, 2).toFixed(2)} s` : ms < 1 ? "<1 ms" : `${Math.round(ms)} ms`);
export const num = (n?: number | null): string => (n === undefined || n === null || Number.isNaN(n) ? "n/a" : Math.round(n).toLocaleString("en-US"));
export const mb = (n?: number | null): string => (n === undefined || n === null || Number.isNaN(n) ? "n/a" : n >= 1024 ? `${round(n / 1024, 1)} GB` : `${Math.round(n)} MB`);
export const signed = (pct: number): string => (pct === 0 ? "0%" : `${pct > 0 ? "+" : "−"}${Math.abs(round(pct, 1))}%`);

/** Shorter display of files outside the project: from their last node_modules folder. */
export const short = (file: string): string => {
  const i = file.replace(/\\/g, "/").lastIndexOf("/node_modules/");
  return i >= 0 ? file.slice(i + 1) : file;
};

export const rangeTime = (s: Stat): string => (s.values.length < 2 ? "" : s.min === s.max ? "identical" : `${time(s.min)} – ${time(s.max)}`);
export const rangeNum = (s?: Stat): string => (!s ? "" : s.values.length < 2 ? "" : s.min === s.max ? "identical" : `${num(s.min)} – ${num(s.max)}`);

export const METRIC_NAMES: Record<string, string> = {
  checkTimeMs: "Check time",
  totalTimeMs: "Total time",
  memoryMB: "Memory",
  types: "Types",
  instantiations: "Instantiations",
  symbols: "Symbols",
  files: "Files",
};

/** Formatter for a metric's unit. */
export const fmtMetric = (metric: string): ((n: number) => string) => (metric.endsWith("Ms") ? time : metric === "memoryMB" ? mb : num);

/** Location as file:line, or just the file when the line is unknown. */
export const where = (file: string, line?: number, column?: number): string => (line ? `${file}:${line}${column ? `:${column}` : ""}` : file);

export type Speed = "fast" | "moderate" | "slow";
export const speedOf = (ms: number): Speed => (ms < SPEED.fastMs ? "fast" : ms <= SPEED.slowMs ? "moderate" : "slow");
export const SPEED_LABEL: Record<Speed, string> = { fast: "Fast", moderate: "Moderate", slow: "Slow" };

/** Short names of the checks, for lists. */
export const CHECK_NAMES: Record<string, string> = {
  "skip-lib-check": "Declaration files",
  "implicit-types": "@types packages",
  "stray-files": "Build output",
  "barrel-imports": "Barrel files",
  "duplicate-packages": "Duplicate packages",
  "explicit-return-types": "Declaration emit",
  checkers: "Parallel checking",
};

/** Signed change in the metric's own unit: "+8,512", "−120 ms", "0". */
export const signedAbs = (metric: string, delta: number): string => (delta === 0 ? "0" : `${delta > 0 ? "+" : "−"}${fmtMetric(metric)(Math.abs(delta))}`);

const MACHINE_DEPENDENT = new Set(["checkTimeMs", "totalTimeMs", "memoryMB"]);

/**
 * Why a delta is shown but not judged, or undefined when it is judged. Timings and memory
 * depend on the machine, and need several runs before a difference means anything.
 */
export function notJudged(c: Comparison, d: MetricDelta): string | undefined {
  if (!MACHINE_DEPENDENT.has(d.metric)) return undefined;
  if (c.timesComparable === false) return "other machine";
  if (c.source === "snapshots" && (d.base.values.length < 2 || d.head.values.length < 2)) return "single run";
  return undefined;
}

/** The metrics a comparison's headline is about: the type-level work, which does not depend on the machine. */
export const grewInTypeWork = (c: Comparison): boolean => c.deltas.some((d) => (d.metric === "types" || d.metric === "instantiations") && !d.withinNoise && d.delta > 0);

/** One line saying what was compared with what. */
export function comparisonSubtitle(c: Comparison): string {
  const sha = (s?: string) => (s ? ` (${s.slice(0, 7)})` : "");
  if (c.source === "snapshots") {
    const runs = c.base.runs === c.head.runs ? `${c.head.runs} run${c.head.runs === 1 ? "" : "s"} per side` : `${c.base.runs} and ${c.head.runs} runs`;
    return `${c.baseRef}${sha(c.baseSha)} → ${c.headRef ?? "head"}${sha(c.headSha)} · snapshots, ${runs}`;
  }
  return `${c.baseRef}${sha(c.baseSha)} → working tree · ${c.runs} interleaved runs per side`;
}
