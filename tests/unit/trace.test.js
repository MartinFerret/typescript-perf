import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { incompleteTrace, summarizeTrace } from "../../dist/trace.js";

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

const withTraceDir = (files, fn) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-test-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  const at = (name) => path.join(dir, name);
  try {
    return fn(at);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const ok = { output: "", code: 0 };

test("a finished trace with its types file is complete, whatever the compiler's exit code", () =>
  withTraceDir({ "trace.json": "[\n{}\n]\n", "types.json": "[]" }, (at) => {
    const files = { tracePaths: [at("trace.json")], typeSources: [{ typesPath: at("types.json") }] };
    assert.equal(incompleteTrace(files, ok), undefined);
    assert.equal(incompleteTrace(files, { output: "a.ts(1,1): error TS2322: ...", code: 2 }), undefined);
  }));

test("a compile that hit Node's heap limit leaves an incomplete trace, even when trace.json exists", () =>
  withTraceDir({ "trace.json": "[\n{}" }, (at) => {
    const files = { tracePaths: [at("trace.json")], typeSources: [] };
    const oom = { output: "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory", code: 134 };
    assert.match(incompleteTrace(files, oom), /incomplete/);
  }));

test("a compiler killed by a signal, or a Go runtime out of memory, leaves an incomplete trace", () =>
  withTraceDir({ "trace.json": "[\n{}\n]\n", "types.json": "[]" }, (at) => {
    const files = { tracePaths: [at("trace.json")], typeSources: [{ typesPath: at("types.json") }] };
    assert.match(incompleteTrace(files, { output: "", code: null }), /incomplete/);
    assert.match(incompleteTrace(files, { output: "fatal error: runtime: out of memory", code: 2 }), /incomplete/);
  }));

test("a trace that is not terminated, or has no types file, is incomplete", () =>
  withTraceDir({ "trace.json": "[\n{}\n]\n", "cut.json": "[\n{},\n{\"pid\":1", "types.json": "[]" }, (at) => {
    const types = [{ typesPath: at("types.json") }];
    assert.match(incompleteTrace({ tracePaths: [at("cut.json")], typeSources: types }, ok), /cut\.json is not terminated/);
    assert.match(incompleteTrace({ tracePaths: [at("trace.json")], typeSources: [] }, ok), /no types file/);
    assert.match(incompleteTrace({ tracePaths: [at("trace.json")], typeSources: [{ typesPath: at("types_1.json") }] }, ok), /types_1\.json is missing/);
    assert.equal(incompleteTrace({ tracePaths: [], typeSources: [] }, ok), "The compiler wrote no trace");
  }));
