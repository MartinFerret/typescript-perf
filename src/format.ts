import { SPEED } from "./constants.js";
import { round } from "./stats.js";
import type { Stat } from "./types.js";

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
