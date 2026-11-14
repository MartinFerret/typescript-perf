import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBudget, defaultTolerance, initialBudget } from "../../dist/budget.js";
import { renderConfigFile } from "../../dist/config.js";
import { stat } from "../../dist/stats.js";

const m = (major, inst = [1000, 1000, 1000]) => ({
  compiler: { name: "typescript", version: `${major}.0.0`, major, bin: "tsc", native: major >= 7, source: "typescript" },
  project: "tsconfig.json", cwd: "/x", mode: "project", runs: 3, warmup: true, flags: [],
  total: { project: "tsconfig.json", checkTimeMs: stat([200, 210, 220]), memoryMB: stat([100, 100, 100]), types: stat([500, 500, 500]), instantiations: stat(inst) },
  stability: { counters: "identical", counterSpreadPct: 0, checkTimeSpreadPct: 10 }, diagnostics: [], warnings: [],
});

test("TypeScript 5/6: zero tolerance on counters", () => {
  assert.equal(defaultTolerance("instantiations", 6), 0);
  const r = checkBudget(m(6, [1001, 1001, 1001]), { instantiations: 1000 });
  assert.equal(r.passed, false);
  assert.match(r.results[0].message, /exceeds budget 1,000 by 0.1%/);
});

test("TypeScript 7: 1% default tolerance on counters, none on time", () => {
  assert.equal(defaultTolerance("instantiations", 7), 1);
  assert.equal(defaultTolerance("checkTimeMs", 7), 0);
  assert.equal(checkBudget(m(7, [1009, 1009, 1009]), { instantiations: 1000 }).passed, true);
  assert.equal(checkBudget(m(7, [1011, 1011, 1011]), { instantiations: 1000 }).passed, false);
});

test("explicit tolerance wins; the median is compared", () => {
  assert.equal(checkBudget(m(6, [900, 1040, 2000]), { instantiations: { max: 1000, tolerance: 5 } }).passed, true);
});

test("initial budget: counters +10%, time +25%, memory +20%, rendered as a config file", () => {
  const c = initialBudget(m(6), "tsconfig.json");
  assert.deepEqual(c.budget, { instantiations: 1100, types: 550, checkTimeMs: 275, memoryMB: 120 });
  const file = renderConfigFile(c);
  assert.match(file, /import \{ defineConfig \} from "typescript-perf";/);
  assert.match(file, /instantiations: 1100,/);
  assert.doesNotMatch(file, /project:/, "the default project is not written");
});
