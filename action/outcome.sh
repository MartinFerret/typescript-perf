#!/usr/bin/env bash
# Fail the job when a fail-on limit was crossed, or the budget exceeded (unless fail-on-budget is false).
# Inputs (environment): FAILED, FAIL_ON_BUDGET, REPORT.
set -euo pipefail

[ "${FAILED:-false}" = "true" ] || exit 0
REPORT="$REPORT" node -e '
  const r = JSON.parse(require("fs").readFileSync(process.env.REPORT, "utf8"));
  const failures = r.comparison?.failures ?? [];
  const budget = r.budget && !r.budget.passed ? r.budget.results.filter((x) => x.status === "fail").map((x) => x.message) : [];
  const esc = (s) => s.replace(/%/g, "%25").replace(/\r?\n/g, "%0A");
  for (const f of failures) console.log(`::error title=typescript-perf::${esc(f)}`);
  if (!failures.length && budget.length && process.env.FAIL_ON_BUDGET !== "true") {
    console.log(`typescript-perf: budget exceeded (not failing: fail-on-budget is false): ${budget.join("; ")}`);
    process.exit(0);
  }
  if (process.env.FAIL_ON_BUDGET === "true") for (const b of budget) console.log(`::error title=typescript-perf budget::${esc(b)}`);
  process.exit(failures.length || (budget.length && process.env.FAIL_ON_BUDGET === "true") ? 1 : 0);
'
