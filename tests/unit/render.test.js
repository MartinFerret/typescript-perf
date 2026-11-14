// The three renderers on real reports (tests/data/reports): every command renders,
// HTML is escaped and self-contained, the terminal output fits and degrades without color.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { renderHtml } from "../../dist/html.js";
import { renderMarkdown } from "../../dist/markdown.js";
import { renderText } from "../../dist/report.js";
import { setColor, width } from "../../dist/color.js";

const dir = new URL("../data/reports/", import.meta.url);
const reports = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), "utf8"))]);

for (const [file, r] of reports) {
  test(`${file}: text, Markdown and HTML render`, () => {
    setColor(false);
    const text = renderText(r);
    assert.ok(text.includes("typescript-perf"));
    assert.doesNotMatch(text, /\x1b\[/, "no ANSI codes without color");
    assert.doesNotMatch(text, /undefined|NaN|\[object Object\]/);
    const html = renderHtml(r);
    assert.match(html, /^<!doctype html>/);
    assert.doesNotMatch(html, /undefined|NaN|\[object Object\]/);
    assert.doesNotMatch(html, /<link |<script src=|https:\/\/fonts\./, "self-contained: no external resources");
    const md = renderMarkdown(r);
    assert.match(md, /^<!-- typescript-perf -->/);
  });
}

test("terminal lines fit the terminal width (except code, which is never wrapped)", () => {
  setColor(true);
  process.stdout.columns = 90;
  const [, r] = reports.find(([f]) => f.startsWith("analyze.next-like"));
  for (const line of renderText(r).split("\n")) {
    if (/[│]\s{2,}\S*\s*[+-] /.test(line) || line.includes("://")) continue;
    assert.ok(width(line) <= 92, `too wide (${width(line)}): ${line}`);
  }
  setColor(false);
});

test("findings show problem, evidence, impact, solution and status", () => {
  setColor(false);
  const [, r] = reports.find(([f]) => f.startsWith("analyze.next-like"));
  const text = renderText(r);
  for (const label of ["Problem", "Evidence", "Impact", "Solution", "Status", "[VERIFIED]"]) assert.ok(text.includes(label), label);
  assert.match(text, /\+\s+"skipLibCheck": true/);
});

test("HTML escapes everything that comes from the project", () => {
  const [, base] = reports.find(([f]) => f.startsWith("analyze.lib-dts"));
  const r = structuredClone(base);
  r.measurement.project = '<img src=x onerror="alert(1)">';
  r.findings[0].evidence[0] = "</script><script>alert(2)</script>";
  const html = renderHtml(r);
  assert.ok(!html.includes('<img src=x onerror="alert(1)">'));
  assert.ok(!html.includes("<script>alert(2)</script>"));
  // The embedded JSON cannot close its script tag, and parses back to the report.
  const json = html.match(/<script type="application\/json" id="report">([\s\S]*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(json), r);
});

test("HTML analyze report leads with the verdict, then fixes, then what is fine", () => {
  const [, r] = reports.find(([f]) => f.startsWith("analyze.next-like"));
  const html = renderHtml(r);
  const order = ["class=\"verdict", ">To fix", ">Already fine", ">Numbers"].map((s) => html.indexOf(s));
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(html, /Fast|Moderate|Slow/);
});
