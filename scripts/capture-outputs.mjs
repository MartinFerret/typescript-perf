#!/usr/bin/env node
/* Capture real compiler outputs from TypeScript 5.9, 6.0 and 7.0 on the
   fixtures into tests/data/<version>/. The parser tests run on these files,
   so a format change in a new compiler shows up as a failing test after
   re-capturing. Absolute paths are replaced by <ROOT>. */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = path.join(root, "tests/fixtures");
const compilers = { "5.9": "node_modules/ts5/bin/tsc", "6.0": "node_modules/ts6/bin/tsc", "7.0": "node_modules/ts7/bin/tsc" };

function run(bin, args, cwd) {
  try {
    return execFileSync(process.execPath, [path.join(root, bin), ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
  } catch (e) {
    return `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
}

const clean = (s) => s.split(root).join("<ROOT>").replace(/\r\n/g, "\n");

for (const [ver, bin] of Object.entries(compilers)) {
  const out = path.join(root, "tests/data", ver);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const save = (name, text) => writeFileSync(path.join(out, name), clean(text));
  save("help.txt", run(bin, ["--help", "--all"], root));
  for (const fx of ["mapped-as", "lib-dts", "errors", "ts7-options"]) {
    const cwd = path.join(fixtures, fx);
    save(`${fx}.diagnostics.txt`, run(bin, ["-p", "tsconfig.json", "--noEmit", "--extendedDiagnostics", "--pretty", "false"], cwd));
  }
  save("lib-dts.explain.txt", run(bin, ["-p", "tsconfig.json", "--noEmit", "--explainFiles", "--pretty", "false"], path.join(fixtures, "lib-dts")));
  save("lib-dts.skiplibcheck.txt", run(bin, ["-p", "tsconfig.json", "--noEmit", "--extendedDiagnostics", "--pretty", "false", "--skipLibCheck"], path.join(fixtures, "lib-dts")));
  // tsc -b writes outputs: build a copy, never the fixture itself.
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "typescript-perf-capture-")));
  cpSync(path.join(fixtures, "references"), tmp, { recursive: true });
  const build = run(bin, ["-b", "tsconfig.json", "--force", "--verbose", "--extendedDiagnostics", "--pretty", "false"], tmp);
  save("references.build.txt", build.split(tmp).join("<ROOT>/tests/fixtures/references"));
  rmSync(tmp, { recursive: true, force: true });
  console.log(`captured TypeScript ${ver}`);
}

// Real typescript-perf reports, for the JSON Schema test.
const reports = path.join(root, "tests/data/reports");
rmSync(reports, { recursive: true, force: true });
mkdirSync(reports, { recursive: true });
const cli = path.join(root, "dist/cli.js");
const report = (name, cwd, args) => {
  let out;
  try {
    out = execFileSync(process.execPath, [cli, ...args, "--json", "--runs", "2"], { cwd: path.join(fixtures, cwd), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, env: { ...process.env, CI: "1" } });
  } catch (e) {
    out = e.stdout;
  }
  writeFileSync(path.join(reports, name), clean(out).split(os.tmpdir()).join("<TMP>"));
  console.log(`captured report ${name}`);
};
report("analyze.lib-dts.ts5.json", "lib-dts", ["--tsc", path.join(root, compilers["5.9"])]);
report("analyze.next-like.ts7.json", "next-like", ["--tsc", path.join(root, compilers["7.0"])]);
report("analyze.ts7-options.ts6.json", "ts7-options", ["--tsc", path.join(root, compilers["6.0"])]);
report("why.mapped-as.ts6.json", "mapped-as", ["why", "--tsc", path.join(root, compilers["6.0"])]);
report("why.mapped-as.ts7.json", "mapped-as", ["why", "--tsc", path.join(root, compilers["7.0"])]);
report("ts7.ts7-options.json", "ts7-options", ["ts7", "--tsc", path.join(root, compilers["6.0"]), "--tsc7", path.join(root, compilers["7.0"])]);
report("ts7.mapped-as.json", "mapped-as", ["ts7", "--tsc", path.join(root, compilers["6.0"]), "--tsc7", path.join(root, compilers["7.0"])]);
