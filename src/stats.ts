import type { Stat } from "./types.js";

/** Median with min and max. Even counts take the mean of the two middle values. */
export function stat(values: number[]): Stat {
  if (!values.length) throw new Error("stat() needs at least one value");
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  const median = s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  return { median, min: s[0], max: s[s.length - 1], values: [...values] };
}

/** Spread (max - min) in percent of the median. 0 when every run gave the same value. */
export function spreadPct(s: Stat): number {
  if (s.median === 0) return s.max === s.min ? 0 : 100;
  return round(((s.max - s.min) / s.median) * 100, 2);
}

export const isIdentical = (s: Stat): boolean => s.min === s.max;

export const round = (n: number, digits = 0): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** Relative change from a to b, in percent of a. */
export const pctChange = (a: number, b: number): number => (a === 0 ? (b === 0 ? 0 : 100) : round(((b - a) / a) * 100, 2));

/**
 * The two samples do not overlap: every "after" run is better than every "before" run.
 * The test typescript-perf uses before claiming a measured gain.
 */
export const clearlyLower = (after: Stat, before: Stat): boolean => after.max < before.min;

/** Counter spread in percent with 4 decimals: TypeScript 7's run-to-run variation is often far below 0.01%. */
export function counterSpread(s: Stat): number {
  return s.median ? round(((s.max - s.min) / s.median) * 100, 4) : 0;
}

/** "0.37%", or "<0.01%" for a real but tiny spread. */
export const fmtPct = (n: number): string => (n > 0 && n < 0.01 ? "<0.01%" : `${round(n, 2)}%`);
