import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertSchema, cli, copyFixture, fixture, json, TSC } from "./helpers.js";

/** Grow the program for real: four more settings sections (192 keys) and a listener for each new key. */
function grow(dir) {
  const config = path.join(dir, "src/config.ts");
  const keys = (n) => Array.from({ length: n }, (_, i) => i);
  const section = (s) => `  extra${s}: {\n${keys(8).map((g) => `    group${g}: {\n${keys(6).map((k) => `      key${k}: string;`).join("\n")}\n    };`).join("\n")}\n  };`;
  const text = readFileSync(config, "utf8").trimEnd();
  writeFileSync(config, `${text.slice(0, text.lastIndexOf("}"))}${[0, 1, 2, 3].map(section).join("\n")}\n}\n`);
  const calls = [0, 1, 2, 3].flatMap((s) => keys(8).flatMap((g) => keys(6).map((k) => `on("extra${s}.group${g}.key${k}:changed", (v) => { void v; });`)));
  appendFileSync(path.join(dir, "src/listeners.ts"), `${calls.join("\n")}\n`);
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });

test("budget --init writes typescript-perf.config.ts; budget passes, then fails when the code grows", async () => {
  const fx = copyFixture("mapped-as");
  try {
    const init = await cli(fx.dir, ["budget", "--init", "--tsc", TSC[6], "--runs", "2"]);
    assert.equal(init.code, 0, init.stderr);
    const file = path.join(fx.dir, "typescript-perf.config.ts");
    assert.ok(existsSync(file));
    assert.match(readFileSync(file, "utf8"), /defineConfig\(\{/);
    assert.equal((await cli(fx.dir, ["budget", "--init", "--tsc", TSC[6]])).code, 2, "never overwrites without --force");

    const pass = await json(fx.dir, ["budget", "--tsc", TSC[6], "--runs", "2"]);
    assert.equal(pass.code, 0);
    assertSchema(assert, pass.report);
    assert.equal(pass.report.budget.passed, true);

    grow(fx.dir);
    const fail = await json(fx.dir, ["budget", "--tsc", TSC[6], "--runs", "2"]);
    assert.equal(fail.code, 1);
    assert.equal(fail.report.budget.passed, false);
    assert.ok(fail.report.budget.results.some((r) => r.metric === "instantiations" && r.status === "fail"));
  } finally {
    fx.dispose();
  }
});

test("compare: a change that adds instantiations fails --fail-on; the worktree is cleaned up", async () => {
  const fx = copyFixture("mapped-as");
  try {
    git(fx.dir, "init", "-q", "-b", "main");
    git(fx.dir, "add", "-A");
    git(fx.dir, "commit", "-q", "-m", "base");
    const same = await json(fx.dir, ["compare", "main", "--tsc", TSC[5], "--runs", "2"]);
    assert.equal(same.code, 0, same.stderr);
    assertSchema(assert, same.report);
    const inst = same.report.comparison.deltas.find((d) => d.metric === "instantiations");
    assert.equal(inst.delta, 0, "same tree, same counters on TypeScript 5");

    grow(fx.dir);
    const grown = await json(fx.dir, ["compare", "main", "--tsc", TSC[5], "--runs", "2", "--fail-on", "instantiations:5%", "--why"]);
    assert.equal(grown.code, 1);
    assertSchema(assert, grown.report);
    assert.match(grown.report.comparison.failures[0], /instantiations grew by/);
    assert.ok(grown.report.comparison.attribution.length > 0);
    assert.equal(git(fx.dir, "worktree", "list").toString().trim().split("\n").length, 1, "temporary worktree removed");
  } finally {
    fx.dispose();
  }
});

test("ts7: speed-up, single-threaded share and no new errors on mapped-as", async () => {
  const { code, report } = await json(fixture("mapped-as"), ["ts7", "--tsc", TSC[6], "--tsc7", TSC[7], "--runs", "2"]);
  assert.equal(code, 0);
  assertSchema(assert, report);
  assert.equal(report.ts7.from.compiler.major, 6);
  assert.equal(report.ts7.to.compiler.major, 7);
  assert.ok(report.ts7.singleThreaded, "TypeScript 7.0 supports --singleThreaded");
  assert.ok(report.ts7.summary.some((s) => /faster with TypeScript 7/.test(s)));
  assert.ok(report.ts7.summary.includes("No new errors with TypeScript 7."));
});

test("ts7: removed options are listed from the compiler's own diagnostics; no timing claims", async () => {
  const { report } = await json(fixture("ts7-options"), ["ts7", "--tsc", TSC[6], "--tsc7", TSC[7], "--runs", "2"]);
  assertSchema(assert, report);
  assert.deepEqual(report.ts7.config.removed.map((r) => r.split(":")[0]).sort(), ["baseUrl", "moduleResolution=node10", "target=ES5"]);
  assert.ok(report.ts7.summary.every((s) => !/faster/.test(s)));
});
