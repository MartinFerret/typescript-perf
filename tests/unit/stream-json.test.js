import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { streamJsonArray } from "../../dist/stream-json.js";

test("streams top-level array objects, with strings containing brackets and escapes", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-test-"));
  const file = path.join(dir, "a.json");
  const items = [{ id: 1, s: "a ] } [ {" }, { id: 2, s: "quote \" and \\\\ backslash", n: [1, [2, { x: 3 }]] }, { id: 3 }];
  writeFileSync(file, `[\n${items.map((i) => JSON.stringify(i)).join(",\n")}]\n`);
  const seen = [];
  const n = await streamJsonArray(file, (v) => seen.push(v));
  rmSync(dir, { recursive: true, force: true });
  assert.equal(n, 3);
  assert.deepEqual(seen, items);
});

test("handles a file larger than one read chunk", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-test-"));
  const file = path.join(dir, "big.json");
  const items = Array.from({ length: 20000 }, (_, i) => ({ id: i, name: `type${i}`, flags: ["Object"] }));
  writeFileSync(file, JSON.stringify(items));
  let count = 0;
  let last;
  await streamJsonArray(file, (v) => {
    count++;
    last = v;
  });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(count, 20000);
  assert.deepEqual(last, items.at(-1));
});
