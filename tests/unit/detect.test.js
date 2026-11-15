// --tsc / --tsc7 given as node_modules/.bin/tsc: a symlink, with an unrelated package.json above it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectCompiler } from "../../dist/detect.js";

/** A project made by `npm init -y && npm i typescript`: package.json 1.0.0 above node_modules/.bin/tsc. */
function layout({ answersVersion }) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "typescript-perf-detect-")));
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "scratch", version: "1.0.0" }));
  const pkg = path.join(root, "node_modules", "typescript");
  mkdirSync(path.join(pkg, "bin"), { recursive: true });
  writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "typescript", version: "7.0.2", bin: { tsc: "./bin/tsc" } }));
  const tsc = path.join(pkg, "bin", "tsc");
  writeFileSync(tsc, answersVersion ? '#!/usr/bin/env node\nif (process.argv.includes("-v")) console.log("Version 7.0.2");\n' : "#!/usr/bin/env node\nprocess.exit(1);\n");
  chmodSync(tsc, 0o755);
  mkdirSync(path.join(root, "node_modules", ".bin"));
  const link = path.join(root, "node_modules", ".bin", "tsc");
  symlinkSync("../typescript/bin/tsc", link);
  return { root, link, tsc, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

test("a .bin symlink is resolved and the version comes from the compiler itself", () => {
  const l = layout({ answersVersion: true });
  try {
    const c = detectCompiler(l.root, l.link);
    assert.equal(c.version, "7.0.2", "not the 1.0.0 of the package.json above node_modules");
    assert.equal(c.major, 7);
    assert.equal(c.native, true);
    assert.equal(c.bin, l.tsc, "the real file is run, not the link");
  } finally {
    l.dispose();
  }
});

test("when tsc -v does not answer, the version comes from the package.json of the real file", () => {
  const l = layout({ answersVersion: false });
  try {
    assert.equal(detectCompiler(l.root, l.link).version, "7.0.2");
  } finally {
    l.dispose();
  }
});

test("a direct path to a real compiler still works (the version printed by tsc -v)", () => {
  const ts6 = path.resolve("node_modules/ts6/bin/tsc");
  const c = detectCompiler(process.cwd(), ts6);
  assert.equal(c.version, "6.0.3");
  assert.equal(c.major, 6);
});
