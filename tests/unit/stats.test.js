import { test } from "node:test";
import assert from "node:assert/strict";
import { clearlyLower, isIdentical, pctChange, spreadPct, stat } from "../../dist/stats.js";
import { delta, parseFailOn } from "../../dist/compare.js";

test("median, min and max keep every value in order", () => {
  assert.deepEqual(stat([30, 10, 20]), { median: 20, min: 10, max: 30, values: [30, 10, 20] });
  assert.equal(stat([10, 20, 30, 40]).median, 25);
});

test("spread and identity", () => {
  assert.equal(spreadPct(stat([100, 110, 105])), 9.52);
  assert.ok(isIdentical(stat([5, 5, 5])));
});

test("'clearly lower' means every run after is faster than every run before", () => {
  assert.ok(clearlyLower(stat([80, 85, 90]), stat([100, 101, 102])));
  assert.ok(!clearlyLower(stat([80, 85, 101]), stat([100, 101, 102])));
});

test("pctChange", () => {
  assert.equal(pctChange(200, 250), 25);
  assert.equal(pctChange(0, 0), 0);
});

test("a delta smaller than either side's spread is within noise", () => {
  assert.equal(delta("checkTimeMs", stat([100, 110, 105]), stat([104, 108, 112])).withinNoise, true);
  const d = delta("instantiations", stat([1000, 1000, 1000]), stat([1200, 1200, 1200]));
  assert.equal(d.withinNoise, false);
  assert.equal(d.deltaPct, 20);
});

test("--fail-on parsing", () => {
  assert.deepEqual(parseFailOn(["instantiations:5%,checkTimeMs:10"]), [
    { metric: "instantiations", pct: 5 },
    { metric: "checkTimeMs", pct: 10 },
  ]);
  assert.throws(() => parseFailOn(["speed:5%"]), /unknown metric/);
  assert.throws(() => parseFailOn(["instantiations"]), /cannot read/);
});
