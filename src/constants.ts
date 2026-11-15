import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FindingId, PatternId } from "./types.js";

export const SCHEMA = "typescript-perf/v1" as const;

export const VERSION: string = (() => {
  try {
    const pkg = new URL("../package.json", import.meta.url);
    return JSON.parse(readFileSync(fileURLToPath(pkg), "utf8")).version as string;
  } catch {
    return "0.0.0";
  }
})();

/** Base URL of the TypeScript Performance Lab. One constant, so it can move to martinferret.dev. */
export const LAB_BASE = "https://martinferret.github.io/typescript-performance-lab/";

/** Where the pattern pages (docs/patterns/<id>.md) are published. */
export const DOCS_BASE = "https://github.com/MartinFerret/typescript-perf/blob/main/docs/patterns/";

export const docsUrl = (id: FindingId | PatternId): string => `${DOCS_BASE}${id}.md`;
export const labUrl = (experiment: string): string => `${LAB_BASE}experiments/${experiment}/`;

/** Lab experiments that measured a pattern. */
export const LAB_EXPERIMENTS: Partial<Record<FindingId | PatternId, string>> = {
  "mapped-type-as-remap": "001-typed-events",
  "stray-files": "001-typed-events",
  checkers: "002-ts6-vs-ts7-type-fest",
};

/** Default tolerance for counters on TypeScript 7, whose counters can vary between identical runs. */
export const TS7_COUNTER_TOLERANCE_PCT = 1;

/**
 * How the check time is labelled in reports. A rule of thumb about waiting, not
 * a measurement of cause: under 2 s a full check feels immediate, over 10 s people
 * start working around it (skipping CI checks, waiting on the editor).
 */
export const SPEED = { fastMs: 2000, slowMs: 10000 } as const;

/**
 * Check-time spread (max − min, in percent of the median) above which a measured
 * condition is flagged: its median is then less reliable. Documented in the README.
 */
export const NOISE_WARN_PCT = 10;
