import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SCHEMA, VERSION } from "../../dist/constants.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

test("one CLI, two names: typescript-perf and tsperf", () => {
  assert.equal(pkg.name, "typescript-perf");
  assert.deepEqual(pkg.bin, { "typescript-perf": "dist/cli.js", tsperf: "dist/cli.js" });
  assert.match(readFileSync(new URL("../../dist/cli.js", import.meta.url), "utf8"), /^#!\/usr\/bin\/env node/);
});

test("schema name, version and exported schema file agree", () => {
  assert.equal(SCHEMA, "typescript-perf/v1");
  assert.equal(VERSION, pkg.version);
  assert.equal(pkg.exports["./schema.json"], "./schema/typescript-perf-v1.schema.json");
  const schema = JSON.parse(readFileSync(new URL("../../schema/typescript-perf-v1.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.properties.schema.const, SCHEMA);
});
