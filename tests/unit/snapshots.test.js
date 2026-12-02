// compare <base.json> <head.json>: no compiler run, so everything is checked on built reports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { attribute, compareSnapshots } from "../../dist/compare.js";
import { report } from "../../dist/index.js";
import { renderHtml } from "../../dist/html.js";
import { renderMarkdown } from "../../dist/markdown.js";
import { renderText } from "../../dist/report.js";
import { stat } from "../../dist/stats.js";

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(JSON.parse(readFileSync(new URL("../../schema/typescript-perf-v1.schema.json", import.meta.url), "utf8")));
const valid = (r) => assert.ok(validate(r), JSON.stringify(validate.errors?.slice(0, 5), null, 2));

/** A snapshot report, as `typescript-perf snapshot --out` writes it. */
function snap({ version = "6.0.3", types = 30000, instantiations = 60000, symbols = 50000, check = [600, 610, 620], session = "aaaaaaaaaaaa", sha = "1111111111111111111111111111111111111111", declarations, cutoff, project = "tsconfig.json" } = {}) {
  const major = Number(version.split(".")[0]);
  const same = (n) => stat(check.map(() => n));
  return report("snapshot", {
    measurement: {
      compiler: { name: "typescript", version, major, bin: "node_modules/typescript/bin/tsc", native: major >= 7, source: "typescript" },
      project, cwd: "/work/app", mode: "project", runs: check.length, warmup: true, flags: [],
      total: { project, checkTimeMs: stat(check), totalTimeMs: stat(check.map((c) => c + 150)), memoryMB: same(120), files: same(67), lines: 5000, types: same(types), instantiations: same(instantiations), symbols: same(symbols) },
      stability: { counters: "identical", counterSpreadPct: 0, checkTimeSpreadPct: 3.28 }, diagnostics: [], warnings: [],
    },
    snapshot: { sha, dirty: false, session, takenAt: "2026-12-02T10:00:00.000Z", ...(declarations ? { declarations } : {}), ...(cutoff !== undefined ? { declarationsCutoff: cutoff } : {}) },
  });
}
const RULES = ["types:5%,types:+500,instantiations:5%,instantiations:+2000"];

test("a snapshot report matches the schema", () => valid(snap({ declarations: [{ name: "Paths", file: "src/paths.ts", line: 3, count: 420 }], cutoff: 2 })));

test("same numbers: nothing is flagged", () => {
  const c = compareSnapshots(snap(), snap({ sha: "2222222222222222222222222222222222222222" }), { baseLabel: "base.json", headLabel: "head.json", failOn: RULES });
  assert.deepEqual(c.failures, []);
  assert.equal(c.source, "snapshots");
  assert.deepEqual(c.thresholds.map((t) => [t.metric, t.status, t.reason]), [["types", "pass", "no change"], ["instantiations", "pass", "no change"]]);
  assert.deepEqual(c.deltas.map((d) => d.metric), ["checkTimeMs", "totalTimeMs", "memoryMB", "types", "instantiations", "symbols", "files"]);
  assert.equal(c.timesComparable, true);
  assert.deepEqual(c.warnings, []);
  valid(report("compare", { comparison: c }));
});

test("more instantiations than both limits: the comparison fails and the reports say why", () => {
  const c = compareSnapshots(snap(), snap({ types: 30400, instantiations: 75000 }), { baseLabel: "base.json", headLabel: "head.json", failOn: RULES });
  assert.equal(c.failures.length, 1);
  assert.match(c.failures[0], /^instantiations grew by 25% \(\+15,000\), above both limits, 5% and \+2,000\./);
  const types = c.thresholds.find((t) => t.metric === "types");
  assert.equal(types.status, "pass");
  assert.equal(types.reason, "+1.33% (+400), below both limits, 5% and +500");
  const r = report("compare", { comparison: c });
  valid(r);
  const md = renderMarkdown(r);
  assert.match(md, /^<!-- typescript-perf -->\n### typescript-perf\n\n\*\*❌ Type-checking cost regression\*\*/);
  assert.match(md, /Snapshots `base\.json` \(1111111\) → `head\.json` \(1111111\), TypeScript 6\.0\.3, 3 runs per side\./);
  // Both values for each metric: relative and absolute.
  assert.match(md, /\| Instantiations \| 60,000 \| 75,000 \| \+25% \| \+15,000 \| 🔺 higher \|/);
  assert.match(md, /\| Types \| 30,000 \| 30,400 \| \+1\.33% \| \+400 \| 🔺 higher \|/);
  assert.match(md, /\| Instantiations \| \+25% \(\+15,000\) \| 5% and \+2,000 \| ❌ above both limits, 5% and \+2,000 \|/);
  assert.match(md, /\| Types \| \+1\.33% \(\+400\) \| 5% and \+500 \| ✅ \+1\.33% \(\+400\), below both limits, 5% and \+500 \|/);
  assert.match(md, /\*\*Failed:\*\* instantiations grew by 25%/);
  const text = renderText(r);
  assert.match(text, /base\.json \(1111111\) → head\.json \(1111111\) · snapshots, 3 runs per side/);
  assert.match(text, /Instantiations\s+60,000\s+75,000\s+\+25%\s+\+15,000/);
  assert.match(text, /\[FAIL\] instantiations grew by 25%/);
  assert.match(renderHtml(r), /Failed/);
});

test("above the percentage but under the floor: passes, and the report names the limit that was not reached", () => {
  const c = compareSnapshots(snap({ types: 3000, instantiations: 1200 }), snap({ types: 3050, instantiations: 1500 }), { failOn: RULES });
  assert.deepEqual(c.failures, []);
  assert.equal(c.thresholds.find((t) => t.metric === "instantiations").reason, "+25% is above 5%, but +300 is below the floor of +2,000");
  assert.match(renderMarkdown(report("compare", { comparison: c })), /\*\*✅ Within limits\*\* \(types or instantiations grew\)/);
});

test("check time is shown but never fails without a rule, even when it doubles", () => {
  const c = compareSnapshots(snap(), snap({ check: [1200, 1210, 1220] }), { failOn: RULES });
  assert.deepEqual(c.failures, []);
  assert.equal(c.deltas.find((d) => d.metric === "checkTimeMs").deltaPct, 98.36);
});

test("snapshots from different machines: timings are shown, not judged, and a time limit is skipped", () => {
  const c = compareSnapshots(snap(), snap({ check: [1200, 1210, 1220], session: "bbbbbbbbbbbb" }), { failOn: ["checkTimeMs:10%", ...RULES] });
  assert.equal(c.timesComparable, false);
  assert.deepEqual(c.failures, []);
  assert.equal(c.thresholds[0].status, "skipped");
  assert.match(c.warnings.join("\n"), /Timings and memory come from different machines or CI runs/);
  const md = renderMarkdown(report("compare", { comparison: c }));
  assert.match(md, /\| Check time \| 610 ms \| 1\.21 s \| \+98\.36% \| \+600 ms \| other machine, not judged \|/);
  assert.match(md, /\*\*✅ No regression\*\*/);
  // On the same machine and run, the same rule applies.
  const same = compareSnapshots(snap(), snap({ check: [1200, 1210, 1220] }), { failOn: ["checkTimeMs:10%"] });
  assert.match(same.failures[0], /^checkTimeMs grew by 98\.36% \(\+600 ms\), above the limit of 10%/);
});

test("different compiler versions: counters are not comparable, no limit is applied", () => {
  const c = compareSnapshots(snap({ version: "6.0.3" }), snap({ version: "7.0.2", instantiations: 90000 }), { failOn: RULES });
  assert.deepEqual(c.failures, []);
  assert.ok(c.thresholds.every((t) => t.status === "skipped"));
  assert.match(c.warnings[0], /Different compilers: the base was measured with TypeScript 6\.0\.3 and the head with 7\.0\.2/);
  valid(report("compare", { comparison: c }));
});

test("a side that was not type-checked (tsconfig errors) is never judged", () => {
  const broken = snap({ types: 340, instantiations: 0 });
  broken.measurement.warnings = ["The compiler stopped on 3 tsconfig errors (TS5108, TS5102) before type-checking: these numbers do not measure your code. Fix the tsconfig first."];
  const c = compareSnapshots(broken, snap(), { baseLabel: "base.json", headLabel: "head.json", failOn: RULES });
  assert.deepEqual(c.failures, []);
  assert.ok(c.thresholds.every((t) => t.status === "skipped" && /base\.json did not type-check the project/.test(t.reason)));
  assert.match(c.warnings[0], /^No --fail-on limit was applied: base\.json did not type-check the project/);
  assert.match(c.warnings.join("\n"), /base\.json: The compiler stopped on 3 tsconfig errors/);
});

test("a file that is not a snapshot is refused with its name", () => {
  assert.throws(() => compareSnapshots({ hello: 1 }, snap(), { baseLabel: "package.json" }), /package\.json is not a typescript-perf report/);
  assert.throws(() => compareSnapshots(snap(), report("why", {}), { headLabel: "why.json" }), /why\.json has no measurement/);
});

test("declarations recorded with --why are compared; a cut list never invents a new declaration", () => {
  const base = [{ name: "Config", file: "src/config.ts", line: 1, count: 300 }, { name: "Old", file: "src/old.ts", line: 4, count: 40 }];
  const head = [{ name: "Paths", file: "src/paths.ts", line: 3, count: 900 }, { name: "Config", file: "src/config.ts", line: 1, count: 320 }, { name: "Tiny", file: "src/tiny.ts", line: 2, count: 3 }];
  const c = compareSnapshots(snap({ declarations: base }), snap({ declarations: head, instantiations: 70000 }), { failOn: RULES });
  assert.deepEqual(c.attribution.map((a) => [a.name, a.delta]), [["Paths", 900], ["Old", -40], ["Config", 20], ["Tiny", 3]]);
  assert.match(renderMarkdown(report("compare", { comparison: c })), /\| `Paths` \| `src\/paths\.ts:3` \| \+900 \|/);
  // The base list was cut at 5 types: "Tiny" (3) may have been there already.
  assert.deepEqual(attribute(base, head, { base: 5 }).map((a) => a.name), ["Paths", "Old", "Config"]);
  assert.equal(compareSnapshots(snap(), snap({ declarations: head })).attribution, undefined);
});
