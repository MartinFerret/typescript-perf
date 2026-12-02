// Parsers against real outputs of TypeScript 5.9, 6.0 and 7.0 (tests/data, from scripts/capture-outputs.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { configDiagnostics, parseBuildOutput, parseDiagnostics, parseErrors, parseExplainFiles, parseHelpFlags, sameDiagnostics, splitPackageId } from "../../dist/parse.js";
import { duplicatePackages, implicitTypeLibraries } from "../../dist/explain.js";

const data = (ver, name) => readFileSync(new URL(`../data/${ver}/${name}`, import.meta.url), "utf8");
const VERSIONS = ["5.9", "6.0", "7.0"];

for (const ver of VERSIONS) {
  test(`${ver}: --extendedDiagnostics gives every counter`, () => {
    const m = parseDiagnostics(data(ver, "mapped-as.diagnostics.txt"));
    for (const k of ["checkTimeMs", "totalTimeMs", "memoryMB", "files", "lines", "types", "instantiations"]) {
      assert.equal(typeof m[k], "number", `${k} missing`);
    }
    assert.ok(m.checkTimeMs > 0 && m.totalTimeMs >= m.checkTimeMs);
    assert.ok(m.instantiations > 10000, "the mapped-as fixture instantiates a lot");
    assert.equal(m.files, 67);
  });

  test(`${ver}: compiler errors are kept whole and sorted, and do not pollute the stats`, () => {
    const out = data(ver, "errors.diagnostics.txt");
    const errors = parseErrors(out);
    assert.equal(errors.length, 3);
    assert.ok(errors.every((e) => /^src\/index\.ts\(\d+,\d+\): error TS\d+: /.test(e)));
    assert.deepEqual([...errors].sort(), errors);
    assert.ok(sameDiagnostics(errors, parseErrors(out)));
    assert.equal(parseDiagnostics(out).files, 65);
  });

  test(`${ver}: --skipLibCheck run parses (check time may be absent or 0)`, () => {
    const m = parseDiagnostics(data(ver, "lib-dts.skiplibcheck.txt"));
    assert.equal(typeof m.checkTimeMs, "number");
    assert.ok(m.checkTimeMs < parseDiagnostics(data(ver, "lib-dts.diagnostics.txt")).checkTimeMs);
  });

  test(`${ver}: tsc -b --verbose gives one block per project, in build order`, () => {
    const blocks = parseBuildOutput(data(ver, "references.build.txt")).filter((b) => b.metrics.checkTimeMs !== undefined);
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].project, /core/);
    assert.match(blocks[1].project, /app/);
    assert.ok(blocks.every((b) => b.metrics.files > 0 && b.metrics.types > 0));
  });

  test(`${ver}: --explainFiles finds the duplicated package by packageId`, () => {
    const files = parseExplainFiles(data(ver, "lib-dts.explain.txt"));
    assert.ok(files.length > 50);
    const dups = duplicatePackages(files);
    assert.deepEqual(dups.map((d) => d.name), ["shared-shapes"]);
    assert.deepEqual(dups[0].instances.map((i) => i.version).sort(), ["1.0.0", "2.0.0"]);
  });

  test(`${ver}: --help --all lists the flags typescript-perf relies on`, () => {
    const flags = parseHelpFlags(data(ver, "help.txt"));
    for (const f of ["--generateTrace", "--explainFiles", "--extendedDiagnostics", "--skipLibCheck"]) assert.ok(flags.has(f), f);
    assert.equal(flags.has("--checkers"), ver === "7.0", "--checkers only exists in TypeScript 7");
    assert.equal(flags.has("--singleThreaded"), ver === "7.0");
  });
}

test("5.9: implicit @types libraries are listed; 6.0 and 7.0 no longer include them", () => {
  assert.deepEqual(implicitTypeLibraries(parseExplainFiles(data("5.9", "lib-dts.explain.txt"))), ["alpha", "beta", "delta", "gamma"]);
  assert.deepEqual(implicitTypeLibraries(parseExplainFiles(data("6.0", "lib-dts.explain.txt"))), []);
  assert.deepEqual(implicitTypeLibraries(parseExplainFiles(data("7.0", "lib-dts.explain.txt"))), []);
});

test("TS 5/6 print lines per category, TS 7 one total: both give a number", () => {
  const five = data("5.9", "mapped-as.diagnostics.txt");
  const seven = data("7.0", "mapped-as.diagnostics.txt");
  assert.match(five, /^Lines of Library:/m);
  assert.match(seven, /^Lines:/m);
  assert.ok(parseDiagnostics(five).lines > 50000);
  assert.ok(parseDiagnostics(seven).lines > 50000);
});

test("TS 7 reports memory allocs and config time; memory is converted from K to MB", () => {
  const m = parseDiagnostics(data("7.0", "mapped-as.diagnostics.txt"));
  assert.equal(typeof m.memoryAllocs, "number");
  assert.equal(typeof m.configTimeMs, "number");
  assert.equal(parseDiagnostics("Memory used:  358912K\n").memoryMB, 350.5);
});

test("tsconfig diagnostics: deprecated in 6.0 (TS5107/TS5101), removed in 7.0 (TS5108/TS5102), none in 5.9", () => {
  const codes = (ver) => configDiagnostics(parseErrors(data(ver, "ts7-options.diagnostics.txt")));
  assert.deepEqual(codes("5.9"), []);
  assert.deepEqual(codes("6.0").map((c) => c.code).sort(), ["TS5101", "TS5107", "TS5107"]);
  assert.deepEqual(codes("7.0").map((c) => c.code).sort(), ["TS5102", "TS5108", "TS5108"]);
  assert.deepEqual(codes("7.0").map((c) => c.option).sort(), ["baseUrl", "moduleResolution=node10", "target=ES5"]);
});

test("TypeScript 6 omits Check time when nothing is checked: read as 0", () => {
  const m = parseDiagnostics(data("6.0", "ts7-options.diagnostics.txt"));
  assert.equal(m.checkTimeMs, 0);
  assert.equal(m.instantiations, 0);
});

test("continuation lines stay attached to their diagnostic", () => {
  const e = parseErrors(data("6.0", "ts7-options.diagnostics.txt"));
  assert.ok(e.some((x) => x.includes("\n  Visit https://aka.ms/ts6")));
});

test("splitPackageId handles scoped packages and deep paths", () => {
  assert.deepEqual(splitPackageId("shared-shapes/index.d.ts@1.0.0"), { name: "shared-shapes", version: "1.0.0" });
  assert.deepEqual(splitPackageId("@types/node/fs.d.ts@22.1.0"), { name: "@types/node", version: "22.1.0" });
  assert.equal(splitPackageId("nothing"), null);
});

test("an error line that looks like 'Key: value' is not a statistic", () => {
  const out = "src/a.ts(1,7): error TS2322: Type 'number' is not assignable to type 'string'.\nCheck time:  0.10s\n";
  assert.equal(parseDiagnostics(out).checkTimeMs, 100);
  assert.deepEqual(parseErrors(out), ["src/a.ts(1,7): error TS2322: Type 'number' is not assignable to type 'string'."]);
});

/* The counters the CI mode compares. Each compiler prints the same five labels for them,
   in a block whose other lines differ: the differences below are the real ones. */
const counter = (text, label) => Number(text.match(new RegExp(`^${label}:\\s+(\\d+)K?$`, "m"))?.[1]);

for (const ver of VERSIONS) {
  test(`${ver}: Types, Instantiations, Symbols, Memory used and Check time are read as printed`, () => {
    const text = data(ver, "mapped-as.diagnostics.txt");
    const m = parseDiagnostics(text);
    assert.equal(m.types, counter(text, "Types"));
    assert.equal(m.instantiations, counter(text, "Instantiations"));
    assert.equal(m.symbols, counter(text, "Symbols"));
    assert.ok(m.symbols > 10000 && m.types > 10000);
    assert.equal(m.memoryMB, Math.round((counter(text, "Memory used") / 1024) * 10) / 10);
    assert.equal(m.checkTimeMs, Number(text.match(/^Check time:\s+([\d.]+)s$/m)[1]) * 1000);
  });
}

test("what differs between 5.9, 6.0 and 7.0 in --extendedDiagnostics", () => {
  const raw = (ver) => parseDiagnostics(data(ver, "mapped-as.diagnostics.txt")).raw;
  const [five, six, seven] = VERSIONS.map(raw);
  // 5.9 and 6.0: lines per category, caches, I/O; 6.0 no longer prints "ResolveLibrary time".
  for (const r of [five, six]) for (const k of ["Lines of Library", "Assignability cache size", "I/O Read time", "Program time", "printTime time"]) assert.ok(k in r, k);
  assert.ok("ResolveLibrary time" in five);
  assert.ok(!("ResolveLibrary time" in six));
  // 7.0: one "Lines" total, "Memory allocs" and "Config time", none of the cache or I/O lines.
  for (const k of ["Lines", "Memory allocs", "Config time"]) assert.ok(k in seven, k);
  for (const k of ["Lines of Library", "Assignability cache size", "I/O Read time", "Program time", "printTime time", "ResolveLibrary time"]) assert.ok(!(k in seven), k);
  // Times: two decimals of a second on 5.9/6.0 (10 ms steps), three on 7.0 (1 ms steps).
  assert.match(five["Check time"], /^\d+\.\d{2}s$/);
  assert.match(six["Check time"], /^\d+\.\d{2}s$/);
  assert.match(seven["Check time"], /^\d+\.\d{3}s$/);
  // 6.0 and 7.0 print no "Check time" at all when tsconfig errors stop the check; 5.9 accepts that tsconfig.
  const stopped = (ver) => parseDiagnostics(data(ver, "ts7-options.diagnostics.txt")).raw;
  assert.ok("Check time" in stopped("5.9"));
  assert.ok(!("Check time" in stopped("6.0")) && !("Check time" in stopped("7.0")));
  // The same program gives different counters with each compiler: snapshots of different versions are not comparable.
  assert.equal(new Set([five, six, seven].map((r) => r["Instantiations"])).size, 3);
});
