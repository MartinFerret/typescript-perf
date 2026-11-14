import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { summarizeTrace } from "../../dist/trace.js";

const withTrace = async (events, fn) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-test-"));
  const file = path.join(dir, "trace.json");
  writeFileSync(file, JSON.stringify(events));
  try {
    return await fn(await summarizeTrace([file], dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("nested variance computations (X events, children first) count their own time only", () =>
  withTrace(
    [
      { pid: 1, tid: 1, ph: "X", name: "getVariancesWorker", ts: 20, dur: 10000, args: { id: 3 } },
      { pid: 1, tid: 1, ph: "X", name: "getVariancesWorker", ts: 15, dur: 30000, args: { id: 2 } },
      { pid: 1, tid: 1, ph: "X", name: "getVariancesWorker", ts: 10, dur: 50000, args: { id: 1 } },
    ],
    (s) => assert.deepEqual([...s.variance].sort(), [["0:1", 20], ["0:2", 20], ["0:3", 10]]),
  ));

test("nested variance computations (B/E pairs) count their own time only", () =>
  withTrace(
    [
      { pid: 1, tid: 1, ph: "B", name: "getVariancesWorker", ts: 0, args: { id: 1 } },
      { pid: 1, tid: 1, ph: "B", name: "getVariancesWorker", ts: 1000, args: { id: 2 } },
      { pid: 1, tid: 1, ph: "E", name: "getVariancesWorker", ts: 31000 },
      { pid: 1, tid: 1, ph: "E", name: "getVariancesWorker", ts: 40000 },
    ],
    (s) => assert.deepEqual([...s.variance].sort(), [["0:1", 10], ["0:2", 30]]),
  ));

test("depth-limit events are attributed to the type they name", () =>
  withTrace(
    [
      { pid: 1, tid: 1, ph: "i", name: "instantiateType_DepthLimit", ts: 1, args: { typeId: 42 } },
      { pid: 1, tid: 1, ph: "i", name: "recursiveTypeRelatedTo_DepthLimit", ts: 2, args: { sourceId: 42, targetId: 7 } },
    ],
    (s) => {
      assert.equal(s.depthLimitEvents, 2);
      assert.deepEqual([...s.depthLimitByType].sort(), [["0:42", 2], ["0:7", 1]]);
    },
  ));
