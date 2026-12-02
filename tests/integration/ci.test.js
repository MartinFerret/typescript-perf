// The CI mode, end to end: the scripts the GitHub Action runs (action/*.sh), on a real git
// repository, with the real compilers. A pull request that adds a costly recursive type must
// fail the job; a neutral one must not. The pull-request comment is posted through a fake `gh`
// that records what it is asked: the GitHub API itself is not exercised here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertSchema, cli, fixture, root } from "./helpers.js";
import { DEFAULT_CI_FAIL_ON } from "../../dist/thresholds.js";

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } })
    .toString()
    .trim();

/** The mini project in a git repository, with TypeScript `major` installed as its own "typescript". */
function project(major) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "typescript-perf-ci-")));
  const repo = path.join(dir, "repo");
  cpSync(fixture("ci-mini"), repo, { recursive: true });
  mkdirSync(path.join(repo, "node_modules"));
  symlinkSync(path.join(root, `node_modules/ts${major}`), path.join(repo, "node_modules/typescript"), "dir");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");
  const base = git(repo, "rev-parse", "HEAD");
  /** A branch from main with an overlay fixture copied over it, committed: a pull request. */
  const pullRequest = (name) => {
    git(repo, "checkout", "-q", "-B", name, "main");
    cpSync(fixture(`ci-mini.${name}`), repo, { recursive: true });
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", name);
    return git(repo, "rev-parse", "HEAD");
  };
  return { dir, repo, base, pullRequest, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Run one of the action's scripts the way action.yml does. Resolves with the exit code, the log and the step outputs. */
function step(script, cwd, env) {
  // The files GitHub gives a step (GITHUB_OUTPUT, GITHUB_STEP_SUMMARY), in the step's work directory or a temporary one.
  const outputs = path.join(env.OUT ?? mkdtempSync(path.join(os.tmpdir(), "typescript-perf-step-")), `outputs-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  mkdirSync(path.dirname(outputs), { recursive: true });
  writeFileSync(outputs, "");
  return new Promise((resolve) => {
    execFile(
      "bash",
      [path.join(root, "action", script)],
      { cwd, maxBuffer: 64 << 20, env: { ...process.env, CI: "1", NO_COLOR: "1", GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: path.join(path.dirname(outputs), "summary.md"), TYPESCRIPT_PERF_CLI: `${process.execPath} ${path.join(root, "dist/cli.js")}`, ...env } },
      (err, stdout, stderr) => {
        const out = Object.fromEntries(readFileSync(outputs, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
        resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, log: stdout + stderr, out });
      },
    );
  });
}

const measure = (p, out, env = {}) => step("measure.sh", p.repo, { MODE: "pr", BASE_SHA: p.base, PROJECT: "tsconfig.json", RUNS: "1", FAIL_ON: DEFAULT_CI_FAIL_ON, WHY: "false", OUT: out, ...env });
const outcome = (r, env = {}) => step("outcome.sh", root, { FAILED: r.out.failed, REPORT: r.out.report, FAIL_ON_BUDGET: "true", OUT: path.dirname(r.out.report), ...env });
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

for (const major of [5, 6, 7]) {
  test(`TypeScript ${major}: a pull request that adds a costly recursive type fails the job; a neutral one does not`, async () => {
    const p = project(major);
    try {
      // 1. The costly pull request, first push: no cache, the base is measured in a worktree.
      p.pullRequest("pr-recursive");
      const out = path.join(p.dir, "out-recursive");
      const first = await measure(p, out);
      assert.equal(first.code, 0, first.log);
      assert.deepEqual([first.out.failed, first.out["base-source"], first.out["save-cache"]], ["true", "worktree", "true"]);
      const report = read(first.out.report);
      assertSchema(assert, report);
      assert.equal(report.command, "compare");
      assert.equal(report.comparison.source, "snapshots");
      assert.equal(report.comparison.baseSha, p.base);
      assert.equal(report.comparison.compiler.major, major);
      const failure = report.comparison.failures.find((f) => f.startsWith("instantiations"));
      assert.match(failure, /^instantiations grew by [\d.]+% \(\+[\d,]+\), above both limits, 5% and \+2,000\. If this growth is expected, raise the limit: --fail-on instantiations:5%,instantiations:\+2000 with higher values/);
      const inst = report.comparison.deltas.find((d) => d.metric === "instantiations");
      assert.ok(inst.delta > 2000 && inst.deltaPct > 100, `instantiations ${inst.base.median} → ${inst.head.median}`);
      // Types grew by more than 5% too. On TypeScript 5 and 6 that is fewer than 500 types, and the floor
      // keeps that rule quiet; TypeScript 7 creates more types for the same code and crosses both limits.
      const types = report.comparison.thresholds.find((t) => t.metric === "types");
      if (major < 7) {
        assert.deepEqual([types.status, types.exceeded], ["pass", { pct: true, abs: false }]);
        assert.match(types.reason, /is above 5%, but \+\d+ is below the floor of \+500/);
        assert.equal(report.comparison.failures.length, 1);
      } else {
        assert.deepEqual([types.status, types.exceeded], ["fail", { pct: true, abs: true }]);
        assert.equal(report.comparison.failures.length, 2);
      }
      const comment = readFileSync(path.join(out, "comment.md"), "utf8");
      assert.match(comment, /^<!-- typescript-perf -->/);
      assert.match(comment, /❌ Type-checking cost regression/);
      assert.match(comment, /Base measured in this job/);
      assert.ok(!existsSync(path.join(out, "pr-number.txt")), "no number outside a pull request event");
      assert.equal(git(p.repo, "worktree", "list").split("\n").length, 1, "temporary worktree removed");
      assert.equal(git(p.repo, "status", "--porcelain"), "", "the project is untouched");
      const failedJob = await outcome(first);
      assert.equal(failedJob.code, 1);
      assert.match(failedJob.log, /::error title=typescript-perf::instantiations grew by/);

      // 2. Second push on the same pull request: the base comes from the cache, same verdict.
      const second = await measure(p, out);
      assert.deepEqual([second.code, second.out.failed, second.out["base-source"], second.out["save-cache"]], [0, "true", "cache", "false"]);
      assert.match(second.log, /restored from the cache/);
      assert.deepEqual(read(second.out.report).comparison.deltas.find((d) => d.metric === "instantiations").delta, inst.delta);
      assert.match(readFileSync(path.join(out, "comment.md"), "utf8"), /Base snapshot restored from the cache/);

      // 3. A cache that cannot be used never fails the job: garbage, then a snapshot of another commit.
      writeFileSync(path.join(out, "cache/snapshot.json"), "not json {");
      const garbage = await measure(p, out);
      assert.deepEqual([garbage.code, garbage.out.failed, garbage.out["base-source"]], [0, "true", "worktree"]);
      assert.match(garbage.log, /cached base snapshot ignored \(it is not valid JSON\)/);
      cpSync(path.join(out, "head.json"), path.join(out, "cache/snapshot.json"));
      const other = await measure(p, out);
      assert.deepEqual([other.code, other.out["base-source"]], [0, "worktree"]);
      assert.match(other.log, /cached base snapshot ignored \(it was taken on another commit\)/);

      // 4. fail-on: none reports the same numbers and never fails.
      const off = await measure(p, out, { FAIL_ON: "none" });
      assert.deepEqual([off.code, off.out.failed], [0, "false"]);
      assert.equal((await outcome(off)).code, 0);

      // 5. The neutral pull request: a rename, a comment, one plain function.
      p.pullRequest("pr-neutral");
      const neutralOut = path.join(p.dir, "out-neutral");
      const neutral = await measure(p, neutralOut);
      assert.equal(neutral.code, 0, neutral.log);
      assert.equal(neutral.out.failed, "false");
      const n = read(neutral.out.report);
      assertSchema(assert, n);
      assert.deepEqual(n.comparison.failures, []);
      assert.ok(n.comparison.thresholds.every((t) => t.status === "pass"));
      for (const metric of ["types", "instantiations"]) assert.equal(n.comparison.deltas.find((d) => d.metric === metric).delta, 0, metric);
      assert.match(readFileSync(path.join(neutralOut, "comment.md"), "utf8"), /✅ No regression/);
      assert.equal((await outcome(neutral)).code, 0);
    } finally {
      p.dispose();
    }
  });
}

test("an ordinary feature grows a small project by more than 5% and passes: the floors are not reached", async () => {
  const p = project(6);
  try {
    p.pullRequest("pr-feature");
    const out = path.join(p.dir, "out");
    const r = await measure(p, out);
    assert.deepEqual([r.code, r.out.failed], [0, "false"], r.log);
    const c = read(r.out.report).comparison;
    for (const t of c.thresholds) {
      assert.deepEqual([t.status, t.exceeded], ["pass", { pct: true, abs: false }], t.metric);
      assert.match(t.reason, /is above 5%, but \+\d+ is below the floor of \+[\d,]+$/);
    }
    assert.match(readFileSync(path.join(out, "comment.md"), "utf8"), /✅ Within limits\*\* \(types or instantiations grew\)/);
    // Without the floors, the same pull request fails on both metrics.
    const strict = await measure(p, out, { FAIL_ON: "types:5%,instantiations:5%" });
    assert.equal(strict.out.failed, "true");
    assert.equal(read(strict.out.report).comparison.failures.length, 2);
    assert.equal((await outcome(strict)).code, 1);
  } finally {
    p.dispose();
  }
});

test("a push to main only records a snapshot, which a later pull request finds in the cache", async () => {
  const p = project(6);
  try {
    const out = path.join(p.dir, "out");
    const push = await step("measure.sh", p.repo, { MODE: "snapshot", PROJECT: "tsconfig.json", RUNS: "1", WHY: "false", OUT: out });
    assert.deepEqual([push.code, push.out.failed, push.out["save-cache"], push.out["base-source"]], [0, "false", "true", "none"], push.log);
    const cached = read(path.join(out, "cache/snapshot.json"));
    assertSchema(assert, cached);
    assert.deepEqual([cached.command, cached.snapshot.sha, cached.snapshot.dirty], ["snapshot", p.base, false]);
    // The pull request, on a job that restored that folder.
    p.pullRequest("pr-recursive");
    const pr = await measure(p, out);
    assert.deepEqual([pr.code, pr.out.failed, pr.out["base-source"]], [0, "true", "cache"], pr.log);
  } finally {
    p.dispose();
  }
});

test("why: the declarations that created the extra types are in the report", async () => {
  const p = project(6);
  try {
    p.pullRequest("pr-recursive");
    const out = path.join(p.dir, "out");
    const r = await measure(p, out, { WHY: "true", PR_NUMBER: "7" });
    assert.equal(readFileSync(path.join(out, "pr-number.txt"), "utf8"), "7\n");
    assert.equal(r.code, 0, r.log);
    const report = read(r.out.report);
    assertSchema(assert, report);
    const top = report.comparison.attribution[0];
    assert.equal(top.file, "src/paths.ts");
    assert.ok(top.delta > 0 && top.base === 0);
    assert.match(readFileSync(path.join(out, "comment.md"), "utf8"), /Where the instantiations changed[\s\S]*`src\/paths\.ts:\d+`/);
    // A cached base without declarations is not enough for why: it is measured again.
    const plain = await measure(p, path.join(p.dir, "out-plain"));
    cpSync(path.join(p.dir, "out-plain/base.json"), path.join(out, "cache/snapshot.json"));
    const again = await measure(p, out, { WHY: "true" });
    assert.equal(plain.out["base-source"], "worktree");
    assert.match(again.log, /cached base snapshot ignored \(it has no declarations for why\)/);
  } finally {
    p.dispose();
  }
});

test("the budget is checked on the head snapshot; fail-on-budget: false reports it without failing", async () => {
  const p = project(6);
  try {
    writeFileSync(path.join(p.repo, "typescript-perf.config.mjs"), "export default { budget: { instantiations: 100 } };\n");
    git(p.repo, "add", "-A");
    git(p.repo, "commit", "-q", "-m", "budget");
    const out = path.join(p.dir, "out");
    const r = await measure(p, out, { FAIL_ON: "none" });
    assert.deepEqual([r.code, r.out.failed], [0, "true"], r.log);
    assert.equal(read(r.out.report).budget.passed, false);
    assert.equal((await outcome(r)).code, 1);
    const lenient = await outcome(r, { FAIL_ON_BUDGET: "false" });
    assert.equal(lenient.code, 0);
    assert.match(lenient.log, /budget exceeded \(not failing: fail-on-budget is false\)/);
  } finally {
    p.dispose();
  }
});

test("the comment is posted once, then updated; a failing API never fails the job", async () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "typescript-perf-gh-")));
  try {
    // A stand-in for the GitHub CLI: lists the comment ids it has "posted", records every call.
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(
      path.join(bin, "gh"),
      `#!/usr/bin/env bash\necho "$*" >> "$GH_LOG"\n[ -n "\${GH_BROKEN:-}" ] && exit 1\ncase "$*" in\n  *"-X POST"*) echo 4242 >> "$GH_STATE";;\n  *"-X PATCH"*) ;;\n  *) cat "$GH_STATE" 2>/dev/null;;\nesac\nexit 0\n`,
    );
    chmodSync(path.join(bin, "gh"), 0o755);
    const body = path.join(dir, "comment.md");
    writeFileSync(body, "<!-- typescript-perf -->\n### typescript-perf\n");
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, GH_LOG: path.join(dir, "log"), GH_STATE: path.join(dir, "state"), GH_TOKEN: "test", REPO: "owner/repo", PR: "7", BODY_FILE: body, OUT: dir };
    const first = await step("comment.sh", dir, env);
    assert.equal(first.code, 0, first.log);
    assert.match(first.log, /comment posted/);
    const second = await step("comment.sh", dir, env);
    assert.match(second.log, /comment 4242 updated/);
    const calls = readFileSync(env.GH_LOG, "utf8").trim().split("\n");
    assert.equal(calls.length, 4);
    assert.match(calls[1], /^api -X POST repos\/owner\/repo\/issues\/7\/comments -F body=@/);
    assert.match(calls[3], /^api -X PATCH repos\/owner\/repo\/issues\/comments\/4242 -F body=@/);
    const broken = await step("comment.sh", dir, { ...env, GH_BROKEN: "1" });
    assert.equal(broken.code, 0);
    assert.match(broken.log, /::warning::typescript-perf: could not read the pull request's comments/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI alone: snapshot --ref, snapshot, compare, with the exit codes CI relies on", async () => {
  const p = project(6);
  try {
    p.pullRequest("pr-recursive");
    const base = await cli(p.repo, ["snapshot", "--ref", "main", "--out", "snapshots/base.json", "--runs", "1"]);
    assert.equal(base.code, 0, base.stderr);
    assert.match(base.stderr, /Snapshot written: snapshots\/base\.json/);
    assert.equal((await cli(p.repo, ["snapshot", "--out", "snapshots/head.json", "--runs", "1"])).code, 0);
    assert.equal(read(path.join(p.repo, "snapshots/base.json")).snapshot.ref, "main");
    // No rule: the comparison is shown and never fails.
    const shown = await cli(p.repo, ["compare", "snapshots/base.json", "snapshots/head.json"]);
    assert.equal(shown.code, 0, shown.stderr);
    assert.match(shown.stdout, /Instantiations\s+[\d,]+\s+[\d,]+\s+\+[\d.]+%\s+\+[\d,]+/);
    const failed = await cli(p.repo, ["compare", "snapshots/base.json", "snapshots/head.json", "--fail-on", "instantiations:5%", "--fail-on", "instantiations:+2000"]);
    assert.equal(failed.code, 1);
    // An absolute floor above the growth: passes.
    assert.equal((await cli(p.repo, ["compare", "snapshots/base.json", "snapshots/head.json", "--fail-on", "instantiations:5%,instantiations:+50000"])).code, 0);
    // Usage errors are exit code 2, with a message that says what to type.
    const one = await cli(p.repo, ["compare", "snapshots/base.json"]);
    assert.equal(one.code, 2);
    assert.match(one.stderr, /compare needs two snapshots: typescript-perf compare snapshots\/base\.json <head\.json>/);
    const missing = await cli(p.repo, ["compare", "snapshots/base.json", "snapshots/nope.json"]);
    assert.equal(missing.code, 2);
    assert.match(missing.stderr, /snapshot not found: snapshots\/nope\.json/);
    assert.equal((await cli(p.repo, ["compare", "snapshots/base.json", "snapshots/head.json", "--fail-on", "instantiations:lots"])).code, 2);
    assert.ok(!existsSync(path.join(p.repo, "snapshots/report.json")));
  } finally {
    p.dispose();
  }
});
