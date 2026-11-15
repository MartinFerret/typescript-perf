// The TypeScript 7 summary says where the speed-up comes from, computed from the measurements.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parallelismSummary } from "../../dist/ts7.js";
import { stat } from "../../dist/stats.js";

const base = { from: stat([2100, 2130, 2150]), fromVersion: "6.0.3" };

test("parallelism helps: the gain is split between the native compiler and parallel checking", () => {
  const [line] = parallelismSummary({ ...base, to: stat([240, 242, 245]), single: stat([600, 610, 620]), cpus: 12 });
  assert.match(line, /native compiler alone is 3.5× faster/);
  assert.match(line, /parallel checking adds 2.5× on this machine \(12 CPUs\)/);
});

test("parallelism brings nothing (the 2-CPU case: 242 ms default, 224 ms single-threaded, overlapping runs)", () => {
  const [line] = parallelismSummary({ ...base, to: stat([220, 242, 300]), single: stat([215, 224, 240]), cpus: 2 });
  assert.match(line, /All of the gain comes from the native compiler \(9.5×\)/);
  assert.match(line, /on this machine \(2 CPUs\), parallel checking by default brings nothing measurable \(factor 0.93/);
  assert.doesNotMatch(line, /rest from parallel/);
});

test("parallelism is slower: single-threaded is clearly faster than the default", () => {
  const [line] = parallelismSummary({ ...base, to: stat([300, 310, 320]), single: stat([220, 224, 230]), cpus: 2 });
  assert.match(line, /All of the gain comes from the native compiler/);
  assert.match(line, /parallel checking by default is slower than one thread \(factor 0.72\)/);
});

test("a --checkers value clearly faster than the default is reported with its number", () => {
  const lines = parallelismSummary({ ...base, to: stat([240, 242, 245]), single: stat([600, 610, 620]), checkers: [{ value: 2, checkTimeMs: stat([300, 305, 310]) }, { value: 8, checkTimeMs: stat([150, 152, 155]) }], cpus: 12 });
  assert.match(lines[1], /--checkers 8 is faster than the default on this machine: 152 ms instead of 242 ms \(14× faster than TypeScript 6.0.3\)/);
});

test("a --checkers value within the noise of the default is not reported", () => {
  const lines = parallelismSummary({ ...base, to: stat([240, 242, 250]), single: stat([600, 610, 620]), checkers: [{ value: 8, checkTimeMs: stat([238, 241, 246]) }], cpus: 12 });
  assert.equal(lines.length, 1);
});
