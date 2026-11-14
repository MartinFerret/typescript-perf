// Every real report in tests/data/reports must match schema/typescript-perf-v1.schema.json,
// and the schema must reject what typescript-perf promises never to output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const schema = JSON.parse(readFileSync(new URL("../../schema/typescript-perf-v1.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);
const dir = new URL("../data/reports/", import.meta.url);
const reports = readdirSync(dir).filter((f) => f.endsWith(".json"));

test("there are real reports to validate", () => assert.ok(reports.length >= 5));

for (const file of reports) {
  test(`${file} matches typescript-perf/v1`, () => {
    const r = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const ok = validate(r);
    assert.ok(ok, JSON.stringify(validate.errors?.slice(0, 5), null, 2));
    assert.equal(r.schema, "typescript-perf/v1");
  });
}

const sample = () => JSON.parse(readFileSync(new URL("analyze.lib-dts.ts5.json", dir), "utf8"));

test("a verified finding without identical diagnostics is invalid", () => {
  const r = sample();
  const f = r.findings.find((x) => x.verification.status === "verified");
  assert.ok(f, "the sample has a verified finding");
  f.verification.diagnosticsIdentical = false;
  assert.equal(validate(r), false);
  delete f.verification.diagnosticsIdentical;
  assert.equal(validate(r), false);
});

test("a finding without evidence is invalid", () => {
  const r = sample();
  r.findings[0].evidence = [];
  assert.equal(validate(r), false);
});

test("unknown fields are rejected (the schema is the contract)", () => {
  const r = sample();
  r.measurement.total.speed = 1;
  assert.equal(validate(r), false);
});
