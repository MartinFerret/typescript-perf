// The CLI on the fixtures, with the real TypeScript 5.9, 6.0 and 7.0 compilers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { assertSchema, cli, copyFixture, fixture, json, TSC } from "./helpers.js";

const RUNS = ["--runs", "2"];
// Findings that need a measured gain: 3 runs, and one retry when a busy machine hides the gain.
// The rules are not relaxed: the retry must still prove the gain outside the noise.
const TIMED = ["--runs", "3"];
async function timed(dir, args, ok) {
  const first = await json(dir, [...args, ...TIMED]);
  return ok(first.report) ? first : json(dir, [...args, ...TIMED]);
}
const ids = (r) => (r.findings ?? []).map((f) => f.id);
const finding = (r, id) => r.findings.find((f) => f.id === id);

for (const v of [5, 6, 7]) {
  test(`TS ${v}: lib-dts: skipLibCheck verified with identical diagnostics; duplicate package found`, async () => {
    const { code, report } = await timed(fixture("lib-dts"), ["--tsc", TSC[v]], (r) => ids(r).includes("skip-lib-check"));
    assert.equal(code, 0);
    assertSchema(assert, report);
    assert.equal(report.measurement.compiler.major, v);
    const s = finding(report, "skip-lib-check");
    assert.equal(s.verification.status, "verified");
    assert.equal(s.verification.diagnosticsIdentical, true);
    assert.ok(s.verification.after.checkTimeMs.max < s.verification.before.checkTimeMs.min);
    assert.ok(ids(report).includes("duplicate-packages"));
    // Implicit @types only exist up to TypeScript 5: there the check runs (and measures the fix), later it does not apply.
    const implicit = report.checks.find((c) => c.id === "implicit-types");
    if (v === 5) assert.match(implicit.detail, /4 unused @types packages|@types packages are loaded without being used/);
    else assert.equal(implicit.status, "not-applicable");
    // Every check reports an outcome.
    assert.equal(report.checks.length, 7);
  });

  test(`TS ${v}: errors: diagnostics are kept and skipLibCheck stays verified`, async () => {
    const { report } = await timed(fixture("errors"), ["--tsc", TSC[v]], (r) => ids(r).includes("skip-lib-check"));
    assertSchema(assert, report);
    assert.equal(report.measurement.diagnostics.length, 3);
    assert.equal(finding(report, "skip-lib-check")?.verification.diagnosticsIdentical, true);
  });

  test(`TS ${v}: dts-only (a type library): skipLibCheck is never suggested`, async () => {
    const { report } = await json(fixture("dts-only"), ["--tsc", TSC[v], ...RUNS]);
    assertSchema(assert, report);
    assert.ok(!ids(report).includes("skip-lib-check"));
  });

  test(`TS ${v}: next-like: incremental is turned off for measuring; dist/ is found, .next/types is not`, async () => {
    const { report } = await timed(fixture("next-like"), ["--tsc", TSC[v]], (r) => ids(r).includes("stray-files"));
    assertSchema(assert, report);
    const stray = finding(report, "stray-files");
    assert.ok(stray, "stray-files expected");
    assert.deepEqual(stray.patch.exclude, ["dist"]);
    assert.ok(stray.where.every((w) => !w.file.includes(".next")));
    assert.ok(report.findings.every((f) => f.verification.status !== "verified" || f.verification.diagnosticsIdentical === true));
  });

  test(`TS ${v}: references: measured with tsc -b, per project`, async () => {
    const { report } = await json(fixture("references"), ["--tsc", TSC[v], ...RUNS, "--no-findings"]);
    assertSchema(assert, report);
    assert.equal(report.measurement.mode, "build");
    assert.deepEqual(report.measurement.projects.map((p) => p.project), ["packages/core/tsconfig.json", "packages/app/tsconfig.json"]);
  });

  test(`TS ${v}: barrel: why proves the barrel with --explainFiles and the trace`, async () => {
    const { report } = await json(fixture("barrel"), ["why", "--tsc", TSC[v]]);
    assertSchema(assert, report);
    const p = report.why.patterns.find((x) => x.pattern === "barrel-reexports");
    assert.ok(p, "barrel-reexports expected");
    assert.equal(p.where.file, "src/lib/index.ts");
  });

  test(`TS ${v}: mapped-as: why finds the \`as\` remap with trace evidence`, async () => {
    const { report } = await json(fixture("mapped-as"), ["why", "--tsc", TSC[v]]);
    assertSchema(assert, report);
    const p = report.why.patterns.find((x) => x.pattern === "mapped-type-as-remap");
    assert.ok(p, "mapped-type-as-remap expected");
    assert.deepEqual(p.where, { file: "src/events.ts", line: 5 });
    assert.ok(p.evidence.some((e) => e.includes("src/listeners.ts")));
    assert.equal(report.why.checkers > 1, v === 7);
  });
}

test("TS 6 and 7: ts7-options stop on tsconfig errors: no findings, a clear warning", async () => {
  for (const v of [6, 7]) {
    const { report } = await json(fixture("ts7-options"), ["--tsc", TSC[v], ...RUNS]);
    assertSchema(assert, report);
    assert.equal(report.findings.length, 0);
    assert.match(report.measurement.warnings[0], /stopped on 3 tsconfig errors/);
  }
});

test("--markdown is a PR comment with a stable marker", async () => {
  const r = await cli(fixture("lib-dts"), ["--tsc", TSC[5], ...RUNS, "--markdown"]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^<!-- typescript-perf -->/);
  assert.match(r.stdout, /\| Check time \|/);
});

test("usage errors exit with 2", async () => {
  assert.equal((await cli(fixture("lib-dts"), ["nope"])).code, 2);
  assert.equal((await cli(fixture("lib-dts"), ["--runs", "0"])).code, 2);
  assert.equal((await cli(fixture("lib-dts"), ["--json", "--markdown"])).code, 2);
  assert.equal((await cli(fixture("lib-dts"), ["-p", "missing.json"])).code, 2);
});

test("type-fest shape (regression): .d.ts sources plus many test files, skipLibCheck never suggested", async () => {
  const fx = copyFixture("dts-only");
  try {
    // 100 test files that use the library: own .d.ts files are now a minority (31 of 131).
    mkdirSync(path.join(fx.dir, "test-d"));
    for (let i = 0; i < 100; i++) writeFileSync(path.join(fx.dir, "test-d", `t${i}.ts`), `export const t${i}: number = ${i};\n`);
    const tsconfig = JSON.parse(readFileSync(path.join(fx.dir, "tsconfig.json"), "utf8"));
    tsconfig.include.push("test-d");
    writeFileSync(path.join(fx.dir, "tsconfig.json"), JSON.stringify(tsconfig));
    const shipsDeclarations = await json(fx.dir, ["--tsc", TSC[6], ...RUNS, "--no-trace"]);
    assert.ok(!ids(shipsDeclarations.report).includes("skip-lib-check"), "a project that ships its own .d.ts is a type library");

    tsconfig.compilerOptions.skipLibCheck = false;
    writeFileSync(path.join(fx.dir, "tsconfig.json"), JSON.stringify(tsconfig));
    const explicit = await json(fx.dir, ["--tsc", TSC[6], ...RUNS, "--no-trace"]);
    assert.ok(!ids(explicit.report).includes("skip-lib-check"), "an explicit skipLibCheck: false is respected");
  } finally {
    fx.dispose();
  }
});

test("FORCE_COLOR in the environment does not reach the compiler (regression)", async () => {
  // tsc colorizes --help under FORCE_COLOR; typescript-perf then missed --explainFiles and --generateTrace.
  const r = await cli(fixture("lib-dts"), ["--tsc", TSC[6], "--runs", "1", "--no-warmup", "--json"], { FORCE_COLOR: "1", NO_COLOR: "" });
  const report = JSON.parse(r.stdout);
  assert.ok(ids(report).includes("duplicate-packages"), "needs --explainFiles");
});

test("--html-out writes a self-contained report", async () => {
  const fx = copyFixture("lib-dts");
  try {
    const file = path.join(fx.dir, "report.html");
    const r = await cli(fx.dir, ["--tsc", TSC[6], "--runs", "1", "--no-warmup", "--no-trace", "--html-out", file]);
    assert.equal(r.code, 0, r.stderr);
    const html = readFileSync(file, "utf8");
    assert.match(html, /^<!doctype html>/);
    assert.match(html, /skip-lib-check/);
  } finally {
    fx.dispose();
  }
});
