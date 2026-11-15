// The TypeScript 7 summary says where the speed-up comes from, computed from the measurements.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parallelismSummary } from "../../dist/ts7.js";
import { stat } from "../../dist/stats.js";
import { readFileSync } from "node:fs";
import { spreadWarnings } from "../../dist/ts7.js";
import { renderMarkdown } from "../../dist/markdown.js";
import { renderHtml } from "../../dist/html.js";
import { renderText } from "../../dist/report.js";
import { setColor } from "../../dist/color.js";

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



test("dispersed runs: a warning names the condition, its spread, and what to do", () => {
  // The 2-CPU case: TS 7 default with checkTimeSpreadPct = 40.91.
  const w = spreadWarnings([
    { label: "TypeScript 6.0.3", checkTimeMs: stat([2100, 2120, 2150]) },
    { label: "TypeScript 7.0.2 (default)", checkTimeMs: stat([200, 220, 290]) },
  ]);
  assert.equal(w.length, 1);
  assert.match(w[0], /TypeScript 7\.0\.2 \(default\) are spread by 40\.91%/);
  assert.match(w[0], /200 ms to 290 ms over 3 runs, above the 10% threshold/);
  assert.match(w[0], /--runs 10/);
  assert.match(w[0], /close other applications/);
});

test("the warning suggests more runs than were made", () => {
  const ten = [200, 205, 210, 215, 220, 225, 230, 240, 260, 290];
  const [w] = spreadWarnings([{ label: "x", checkTimeMs: stat(ten) }]);
  assert.match(w, /over 10 runs/);
  assert.match(w, /--runs 20/);
  assert.doesNotMatch(w, /--runs 10\b/);
});

test("stable runs: no warning, and exactly 10% is not above the threshold", () => {
  assert.deepEqual(spreadWarnings([{ label: "TypeScript 7.0.2 (default)", checkTimeMs: stat([240, 242, 245]) }]), []);
  assert.deepEqual(spreadWarnings([{ label: "x", checkTimeMs: stat([95, 100, 105]) }]), [], "10% spread is at the threshold");
  assert.equal(spreadWarnings([{ label: "x", checkTimeMs: stat([95, 100, 106]) }]).length, 1);
  assert.deepEqual(spreadWarnings([{ label: "x", checkTimeMs: stat([100]) }]), [], "a single run has no spread to judge");
});

test("the warning reaches JSON, Markdown, HTML and the terminal", () => {
  const r = JSON.parse(readFileSync(new URL("../data/reports/ts7.mapped-as.json", import.meta.url), "utf8"));
  const w = spreadWarnings([{ label: "TypeScript 7.0.2 (default)", checkTimeMs: stat([200, 220, 290]) }]);
  r.ts7.warnings = w;
  r.ts7.summary.push(...w);
  const md = renderMarkdown(r);
  assert.match(md, /> \[!WARNING\]/);
  assert.match(md, /^> - Check times of TypeScript 7\.0\.2 \(default\) are spread by 40\.91%/m, "one list item per warning, so GitHub keeps them apart");
  assert.match(md, /spread by 40\.91%/);
  assert.match(md, /\| Condition \| Check time \|/, "ts7 Markdown has its table");
  assert.match(renderHtml(r), /Noisy measurements[\s\S]*spread by 40\.91%/);
  setColor(false);
  assert.match(renderText(r), /\[WARNING\] Check times of TypeScript 7\.0\.2 \(default\) are spread by 40\.91%/);
});
