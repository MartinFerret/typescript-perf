import { METRIC_NAMES, fmtMetric } from "./format.js";
import type { DeltaMetric, MetricDelta, ThresholdResult } from "./types.js";

/* `--fail-on` rules. A rule is `metric:5%` (growth relative to the base) or
   `metric:+2000` (growth in the metric's own unit). Two rules on the same metric
   are one limit with a floor: the metric fails only when it is above both, so a
   small project does not fail on a few hundred instantiations that happen to be 6%. */

export const THRESHOLD_METRICS: DeltaMetric[] = ["checkTimeMs", "totalTimeMs", "memoryMB", "types", "instantiations", "symbols", "files"];

export interface Threshold {
  metric: DeltaMetric;
  pct?: number;
  abs?: number;
}

/**
 * What the GitHub Action applies when `fail-on` is not set: 1% on types and on
 * instantiations, each with an absolute floor (1,000 types, 2,000 instantiations). The floors are documented in the
 * README ("Thresholds"), with the measurements they come from.
 */
export const DEFAULT_CI_FAIL_ON = "types:1%,types:+1000,instantiations:1%,instantiations:+2000";

/** Metrics that depend on the machine: not judged when the two sides were measured on different machines. */
export const MACHINE_METRICS = new Set<DeltaMetric>(["checkTimeMs", "totalTimeMs", "memoryMB"]);

/**
 * Parse `--fail-on instantiations:5%,instantiations:+2000,checkTimeMs:15%`.
 * A bare number (`instantiations:5`) is a percentage, as it has been since 0.2.
 * Rules on the same metric are merged; the last one of each kind wins.
 */
export function parseThresholds(spec: string[]): Threshold[] {
  const by = new Map<DeltaMetric, Threshold>();
  for (const raw of spec.flatMap((s) => s.split(","))) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(\w+):(\+?)(\d+(?:\.\d+)?)(%?)$/);
    if (!m || (m[2] && m[4])) {
      throw new Error(`--fail-on: cannot read "${part}". Use metric:percent% or metric:+amount, e.g. instantiations:5%,instantiations:+2000`);
    }
    const metric = m[1] as DeltaMetric;
    if (!THRESHOLD_METRICS.includes(metric)) throw new Error(`--fail-on: unknown metric "${metric}" (${THRESHOLD_METRICS.join(", ")})`);
    const t = by.get(metric) ?? { metric };
    if (m[2]) t.abs = Number(m[3]);
    else t.pct = Number(m[3]);
    by.set(metric, t);
  }
  return [...by.values()];
}

const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
const pctText = (n: number) => `${sign(n)}${Math.abs(n)}%`;

/** "5% and +2,000", in the metric's unit. */
export function limitText(t: Pick<ThresholdResult, "metric" | "limitPct" | "limitAbs">): string {
  const f = fmtMetric(t.metric);
  return [t.limitPct !== undefined ? `${t.limitPct}%` : "", t.limitAbs !== undefined ? `+${f(t.limitAbs)}` : ""].filter(Boolean).join(" and ");
}

/** The rule as it is written on the command line, with other values: what to change to move the limit. */
function howToSet(t: Threshold): string {
  const rules = [t.pct !== undefined ? `${t.metric}:${t.pct}%` : "", t.abs !== undefined ? `${t.metric}:+${t.abs}` : ""].filter(Boolean).join(",");
  return `--fail-on ${rules}`;
}

export interface EvaluateOptions {
  /** A reason why no limit can be judged at all (e.g. the two sides used different compilers). */
  skipAll?: string;
  /** A reason why limits on time and memory cannot be judged (the two sides were measured on different machines). */
  skipTimes?: string;
}

/**
 * Apply the limits to the measured deltas. A metric fails when its growth is
 * outside the run-to-run noise and above every limit given for it.
 */
export function evaluateThresholds(thresholds: Threshold[], deltas: MetricDelta[], o: EvaluateOptions = {}): ThresholdResult[] {
  return thresholds.map((t) => {
    const name = METRIC_NAMES[t.metric] ?? t.metric;
    const d = deltas.find((x) => x.metric === t.metric);
    const base = { metric: t.metric, ...(t.pct !== undefined ? { limitPct: t.pct } : {}), ...(t.abs !== undefined ? { limitAbs: t.abs } : {}) };
    if (!d) {
      return { ...base, delta: 0, deltaPct: 0, exceeded: {}, status: "skipped" as const, reason: "not reported by both sides", message: `${name}: not reported by both sides, the limit was not applied` };
    }
    const f = fmtMetric(t.metric);
    const change = `${pctText(d.deltaPct)} (${sign(d.delta)}${f(Math.abs(d.delta))})`;
    const exceeded = {
      ...(t.pct !== undefined ? { pct: d.deltaPct > t.pct } : {}),
      ...(t.abs !== undefined ? { abs: d.delta > t.abs } : {}),
    };
    const result = { ...base, delta: d.delta, deltaPct: d.deltaPct, exceeded };
    const skip = o.skipAll ?? (MACHINE_METRICS.has(t.metric) ? o.skipTimes : undefined);
    if (skip) return { ...result, status: "skipped" as const, reason: `not applied: ${skip}`, message: `${name} changed by ${change}: the limit ${limitText(base)} was not applied, ${skip}` };
    const flags = Object.values(exceeded);
    const all = flags.length > 0 && flags.every(Boolean);
    if (all && !d.withinNoise) {
      const above = flags.length === 2 ? `above both limits, ${limitText(base)}` : `above the limit of ${limitText(base)}`;
      return {
        ...result,
        status: "fail" as const,
        reason: above,
        // Starts with the metric's key, as in 0.2 ("instantiations grew by 12% ...").
        message: `${t.metric} grew by ${pctText(d.deltaPct).replace(/^\+/, "")} (${sign(d.delta)}${f(Math.abs(d.delta))}), ${above}. If this growth is expected, raise the limit: ${howToSet(t)} with higher values (the fail-on input of the GitHub Action).`,
      };
    }
    let why: string;
    if (d.delta <= 0) why = d.delta === 0 ? "no change" : `${change}: it went down`;
    else if (all) why = `${change} is above ${limitText(base)}, but within the run-to-run noise of the measurement`;
    else if (flags.length === 2 && (exceeded.pct || exceeded.abs)) {
      why = exceeded.pct
        ? `${pctText(d.deltaPct)} is above ${t.pct}%, but ${sign(d.delta)}${f(Math.abs(d.delta))} is below the floor of +${f(t.abs!)}`
        : `${sign(d.delta)}${f(Math.abs(d.delta))} is above +${f(t.abs!)}, but ${pctText(d.deltaPct)} is below ${t.pct}%`;
    } else why = `${change}, below ${flags.length === 2 ? "both limits, " : "the limit of "}${limitText(base)}`;
    return { ...result, status: "pass" as const, reason: why, message: `${name}: ${why}` };
  });
}
