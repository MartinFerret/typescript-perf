// --fail-on rules: relative (metric:5%), absolute (metric:+2000), and both as a limit with a floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { delta, parseFailOn } from "../../dist/compare.js";
import { stat } from "../../dist/stats.js";
import { DEFAULT_CI_FAIL_ON, evaluateThresholds, parseThresholds } from "../../dist/thresholds.js";

const d = (metric, base, head) => delta(metric, stat(base), stat(head));

test("a bare number is a percentage, as in 0.2; +N is absolute; rules on one metric are merged", () => {
  assert.deepEqual(parseThresholds(["instantiations:5"]), [{ metric: "instantiations", pct: 5 }]);
  assert.deepEqual(parseThresholds(["instantiations:5%,checkTimeMs:12.5%"]), [{ metric: "instantiations", pct: 5 }, { metric: "checkTimeMs", pct: 12.5 }]);
  assert.deepEqual(parseThresholds(["types:+500"]), [{ metric: "types", abs: 500 }]);
  assert.deepEqual(parseThresholds(["types:5%", "types:+500, instantiations:+2000"]), [{ metric: "types", pct: 5, abs: 500 }, { metric: "instantiations", abs: 2000 }]);
  assert.deepEqual(parseThresholds([]), []);
});

test("parseFailOn (0.2 API) still returns the percentage rules", () => {
  assert.deepEqual(parseFailOn(["instantiations:5%,checkTimeMs:10"]), [{ metric: "instantiations", pct: 5 }, { metric: "checkTimeMs", pct: 10 }]);
  assert.deepEqual(parseFailOn(["instantiations:+2000"]), []);
});

test("unreadable rules and unknown metrics are errors that show the syntax", () => {
  assert.throws(() => parseThresholds(["instantiations"]), /cannot read "instantiations".*metric:percent% or metric:\+amount/);
  assert.throws(() => parseThresholds(["instantiations:+5%"]), /cannot read/);
  assert.throws(() => parseThresholds(["instantiations:-5%"]), /cannot read/);
  assert.throws(() => parseThresholds(["speed:5%"]), /unknown metric "speed" \(checkTimeMs, totalTimeMs, memoryMB, types, instantiations, symbols, files\)/);
});

test("the action's default limits parse: 1% with a floor, on types and instantiations only", () => {
  assert.deepEqual(parseThresholds([DEFAULT_CI_FAIL_ON]), [{ metric: "types", pct: 1, abs: 1000 }, { metric: "instantiations", pct: 1, abs: 2000 }]);
});

test("percent only: fails above it, and the message says by how much and how to change the limit", () => {
  const [r] = evaluateThresholds(parseThresholds(["instantiations:5%"]), [d("instantiations", [1000], [1100])]);
  assert.equal(r.status, "fail");
  assert.deepEqual(r.exceeded, { pct: true });
  assert.equal(r.limitPct, 5);
  assert.equal(r.limitAbs, undefined);
  assert.match(r.message, /^instantiations grew by 10% \(\+100\), above the limit of 5%\./);
  assert.match(r.message, /--fail-on instantiations:5% with higher values \(the fail-on input of the GitHub Action\)/);
});

test("percent and absolute: fails only above both", () => {
  const rules = parseThresholds(["instantiations:5%,instantiations:+2000"]);
  const [both] = evaluateThresholds(rules, [d("instantiations", [10000], [13000])]);
  assert.equal(both.status, "fail");
  assert.deepEqual(both.exceeded, { pct: true, abs: true });
  assert.match(both.message, /^instantiations grew by 30% \(\+3,000\), above both limits, 5% and \+2,000\./);
  assert.match(both.message, /--fail-on instantiations:5%,instantiations:\+2000/);

  // A small project: +30% is only 300 instantiations.
  const [small] = evaluateThresholds(rules, [d("instantiations", [1000], [1300])]);
  assert.equal(small.status, "pass");
  assert.deepEqual(small.exceeded, { pct: true, abs: false });
  assert.equal(small.reason, "+30% is above 5%, but +300 is below the floor of +2,000");
  assert.equal(small.message, "Instantiations: +30% is above 5%, but +300 is below the floor of +2,000");

  // A large project: 3,000 more instantiations are 0.03%.
  const [large] = evaluateThresholds(rules, [d("instantiations", [10_000_000], [10_003_000])]);
  assert.equal(large.status, "pass");
  assert.deepEqual(large.exceeded, { pct: false, abs: true });
  assert.equal(large.reason, "+3,000 is above +2,000, but +0.03% is below 5%");

  const [under] = evaluateThresholds(rules, [d("instantiations", [100000], [100500])]);
  assert.equal(under.status, "pass");
  assert.equal(under.reason, "+0.5% (+500), below both limits, 5% and +2,000");
});

test("a limit equal to the growth is not exceeded; a drop and no change pass", () => {
  const rules = parseThresholds(["types:5%"]);
  assert.equal(evaluateThresholds(rules, [d("types", [1000], [1050])])[0].status, "pass");
  assert.equal(evaluateThresholds(rules, [d("types", [1000], [1051])])[0].status, "fail");
  assert.equal(evaluateThresholds(rules, [d("types", [1000], [900])])[0].reason, "−10% (−100): it went down");
  assert.equal(evaluateThresholds(rules, [d("types", [1000], [1000])])[0].reason, "no change");
});

test("growth inside the run-to-run noise does not fail (TypeScript 7 counters can vary)", () => {
  const [r] = evaluateThresholds(parseThresholds(["checkTimeMs:5%"]), [d("checkTimeMs", [100, 140, 100], [130, 110, 150])]);
  assert.equal(r.status, "pass");
  assert.match(r.reason, /above 5%, but within the run-to-run noise/);
});

test("limits that cannot be judged are skipped, with the reason", () => {
  const rules = parseThresholds(["instantiations:5%,checkTimeMs:10%,memoryMB:10%,symbols:1%"]);
  const deltas = [d("instantiations", [1000], [2000]), d("checkTimeMs", [100], [200]), d("memoryMB", [100], [200])];
  const other = evaluateThresholds(rules, deltas, { skipTimes: "the two snapshots were measured on different machines" });
  assert.deepEqual(other.map((r) => r.status), ["fail", "skipped", "skipped", "skipped"]);
  assert.match(other[1].message, /^Check time changed by \+100% \(\+100 ms\): the limit 10% was not applied, the two snapshots were measured on different machines$/);
  assert.equal(other[3].reason, "not reported by both sides");
  const all = evaluateThresholds(rules, deltas, { skipAll: "the base was measured with TypeScript 6.0.3 and the head with 7.0.2" });
  assert.ok(all.every((r) => r.status === "skipped"));
});
