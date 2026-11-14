import { TS7_COUNTER_TOLERANCE_PCT } from "./constants.js";
import { METRIC_NAMES } from "./format.js";
import type { BudgetConfig, BudgetMetric, BudgetReport, BudgetResult, BudgetRule, Measurement, Stat, TypeScriptPerfConfig } from "./types.js";

const COUNTERS: BudgetMetric[] = ["instantiations", "types"];
const METRICS: BudgetMetric[] = ["instantiations", "types", "checkTimeMs", "memoryMB"];

const pick = (m: Measurement, metric: BudgetMetric): Stat | undefined =>
  metric === "instantiations" ? m.total.instantiations : metric === "types" ? m.total.types : metric === "checkTimeMs" ? m.total.checkTimeMs : m.total.memoryMB;

/** Default tolerance: 0 on TypeScript 5/6 (deterministic counters), 1% for counters on 7 (they can vary run to run). */
export function defaultTolerance(metric: BudgetMetric, compilerMajor: number): number {
  return compilerMajor >= 7 && COUNTERS.includes(metric) ? TS7_COUNTER_TOLERANCE_PCT : 0;
}

const normalize = (v: number | BudgetRule): BudgetRule => (typeof v === "number" ? { max: v } : v);

/** Compare a measurement against the budget. The median is what is compared. */
export function checkBudget(measurement: Measurement, budget: BudgetConfig, configPath = "typescript-perf.config.ts"): BudgetReport {
  const results: BudgetResult[] = [];
  for (const metric of METRICS) {
    const raw = budget[metric];
    if (raw === undefined) continue;
    const rule = normalize(raw);
    const tolerancePct = rule.tolerance ?? defaultTolerance(metric, measurement.compiler.major);
    const limit = Math.round(rule.max * (1 + tolerancePct / 100) * 100) / 100;
    const s = pick(measurement, metric);
    if (!s) {
      results.push({ metric, max: rule.max, tolerancePct, limit, actual: NaN, status: "fail", message: `${METRIC_NAMES[metric]}: this compiler does not report it` });
      continue;
    }
    const actual = s.median;
    const pass = actual <= limit;
    const over = Math.round(((actual - rule.max) / rule.max) * 1000) / 10;
    results.push({
      metric,
      max: rule.max,
      tolerancePct,
      limit,
      actual,
      status: pass ? "pass" : "fail",
      message: pass
        ? `${METRIC_NAMES[metric]} ${fmt(actual, metric)} within budget ${fmt(rule.max, metric)}${tolerancePct ? ` (+${tolerancePct}% tolerance)` : ""}`
        : `${METRIC_NAMES[metric]} ${fmt(actual, metric)} exceeds budget ${fmt(rule.max, metric)} by ${over}%${tolerancePct ? ` (tolerance ${tolerancePct}%)` : ""}`,
    });
  }
  return { configPath, passed: results.every((r) => r.status === "pass"), results, measurement };
}

const fmt = (n: number, metric: BudgetMetric) =>
  metric === "checkTimeMs" ? `${Math.round(n)} ms` : metric === "memoryMB" ? `${Math.round(n)} MB` : n.toLocaleString("en-US");

/**
 * A starting budget from the current measurement plus a safety margin: counters
 * +10% (they only move when the code does), time +25% and memory +20% (they
 * depend on the machine).
 */
export function initialBudget(m: Measurement, project?: string): TypeScriptPerfConfig {
  const budget: BudgetConfig = {};
  const up = (n: number, pct: number) => Math.ceil(n * (1 + pct / 100));
  if (m.total.instantiations) budget.instantiations = up(m.total.instantiations.max, 10);
  if (m.total.types) budget.types = up(m.total.types.max, 10);
  budget.checkTimeMs = up(m.total.checkTimeMs.max, 25);
  if (m.total.memoryMB) budget.memoryMB = up(m.total.memoryMB.max, 20);
  return { ...(project && project !== "tsconfig.json" ? { project } : {}), budget };
}
