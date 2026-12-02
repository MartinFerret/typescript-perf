#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { initialBudget } from "./budget.js";
import { bold, cyan, dim, green, red, setColor } from "./color.js";
import { loadConfig, renderConfigFile } from "./config.js";
import { VERSION } from "./constants.js";
import { detectCompiler, resolveProject } from "./detect.js";
import { analyze, compare, compareSnapshots, measure, report, snapshot, ts7Report, why } from "./index.js";
import { checkBudget } from "./budget.js";
import { renderHtml } from "./html.js";
import { renderMarkdown } from "./markdown.js";
import { progress } from "./progress.js";
import { renderText } from "./report.js";
import type { Report } from "./types.js";

const HELP = `typescript-perf ${VERSION}: what your TypeScript types cost, why, and fixes proven on your project.

Usage (tsperf is a shorter name for the same command)
  tsperf [options]                 measure the type-check and list verified findings
  tsperf why [options]             where the check time goes (one trace)
  tsperf compare <ref> [options]   working tree vs a git ref (e.g. origin/main), interleaved runs
  tsperf snapshot --out <file>     measure and write the numbers to a file (--ref <ref>: measure a git ref)
  tsperf compare <base.json> <head.json>   compare two snapshots, no compiler run (for CI)
  tsperf budget [options]          fail when the project exceeds its budget
  tsperf budget --init             write typescript-perf.config.ts from the current numbers
  tsperf ts7 [options]             current TypeScript vs TypeScript 7 on this project

Options
  -p, --project <path>   tsconfig to measure (default: tsconfig.json)
  -r, --runs <n>         measured runs per side (default: 3)
      --no-warmup        do not discard a first warm-up run
      --tsc <path>       compiler binary (default: the project's own TypeScript)
      --tsc7 <path>      TypeScript 7 binary for \`ts7\` (default: @typescript/native-preview)
      --no-findings      measure only
      --no-trace         skip the trace (faster; no trace-based findings)
      --why              compare, snapshot: attribute the instantiation delta to declarations
      --fail-on <rules>  compare: exit 1 when a metric grows more, e.g. instantiations:5%,instantiations:+2000
                         metric:N% is relative, metric:+N absolute; both on one metric: it must exceed both
      --out <file>       snapshot: where to write the snapshot (JSON)
      --ref <ref>        snapshot: measure this git ref instead of the working tree
      --open             why: keep the trace and print how to open it in Perfetto
      --json             JSON output (schema typescript-perf/v1)
      --markdown         Markdown output (for a PR comment)
      --json-file <path> also write the JSON report to this file (one run, two outputs)
      --html             also write an HTML report and open it in the browser
      --html-out <path>  where to write the HTML report (default: the system temp folder)
      --no-open          write the HTML report without opening it
  -h, --help             this help
  -v, --version          version

Exit codes: 0 ok, 1 budget exceeded or --fail-on crossed, 2 usage or compiler error.
Docs: https://github.com/MartinFerret/typescript-perf
`;

const COMMANDS = new Set(["analyze", "why", "compare", "budget", "ts7", "snapshot"]);

/** Read a snapshot file, with an error that says which file and why. */
function readSnapshot(cwd: string, file: string): Report {
  const abs = path.resolve(cwd, file);
  if (!existsSync(abs)) fail(`snapshot not found: ${file}`);
  try {
    return JSON.parse(readFileSync(abs, "utf8")) as Report;
  } catch (e) {
    fail(`${file} is not valid JSON: ${(e as Error).message}`);
  }
}

function fail(message: string, code = 2): never {
  const [first, ...rest] = message.split("\n");
  process.stderr.write(`\n${red("✖")} ${bold(first)}\n${rest.map((l) => `  ${dim(l)}\n`).join("")}\n`);
  process.exit(code);
}

/** Open a file with the system's default application. Best effort, never fails the run. */
function openFile(file: string): void {
  const [cmd, args] = process.platform === "darwin" ? ["open", [file]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", file]] : ["xdg-open", [file]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
  } catch {
    /* no browser available */
  }
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        project: { type: "string", short: "p" },
        runs: { type: "string", short: "r" },
        "no-warmup": { type: "boolean" },
        tsc: { type: "string" },
        tsc7: { type: "string" },
        "no-findings": { type: "boolean" },
        "no-trace": { type: "boolean" },
        fast: { type: "boolean" },
        why: { type: "boolean" },
        "fail-on": { type: "string", multiple: true },
        open: { type: "boolean" },
        out: { type: "string" },
        ref: { type: "string" },
        init: { type: "boolean" },
        force: { type: "boolean" },
        json: { type: "boolean" },
        markdown: { type: "boolean" },
        "json-file": { type: "string" },
        html: { type: "boolean" },
        "html-out": { type: "string" },
        "no-open": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (e) {
    fail(`${(e as Error).message}\nRun typescript-perf --help.`);
  }
  const { values: v, positionals } = parsed;
  if (v.help) return process.stdout.write(HELP), 0;
  if (v.version) return process.stdout.write(`${VERSION}\n`), 0;
  if (v.json && v.markdown) fail("--json and --markdown cannot be combined");

  const [first, ...rest] = positionals;
  const command = first && COMMANDS.has(first) ? first : first ? fail(`unknown command "${first}". Run typescript-perf --help.`) : "analyze";
  const machine = Boolean(v.json || v.markdown);
  if (machine) setColor(false);

  const cwd = process.cwd();
  const compilerForConfig = (() => {
    try {
      return detectCompiler(cwd, v.tsc);
    } catch {
      return undefined;
    }
  })();
  const loaded = await loadConfig(cwd, compilerForConfig).catch((e: Error) => fail(`could not read the config: ${e.message}`));
  const cfg = loaded?.config ?? {};
  const runs = Number(v.runs ?? cfg.runs ?? 3);
  if (!Number.isInteger(runs) || runs < 1 || runs > 50) fail("--runs must be an integer between 1 and 50");
  const spinner = progress(!machine && Boolean(process.stderr.isTTY) && !process.env.CI);
  const common = {
    cwd,
    project: v.project ?? cfg.project,
    tsc: v.tsc,
    runs,
    warmup: v["no-warmup"] ? false : cfg.warmup ?? true,
    onProgress: (m: string) => spinner.update(m),
  };
  const wantHtml = Boolean(v.html || v["html-out"]);
  const out = (r: Report) => {
    spinner.stop();
    if (v["json-file"]) writeFileSync(path.resolve(cwd, v["json-file"]), JSON.stringify(r, null, 2) + "\n");
    process.stdout.write((v.json ? JSON.stringify(r, null, 2) : v.markdown ? renderMarkdown(r) : renderText(r, { open: v.open })) + "\n");
    if (wantHtml) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const file = v["html-out"] ? path.resolve(cwd, v["html-out"]) : path.join(os.tmpdir(), `typescript-perf-${r.command}-${stamp}.html`);
      writeFileSync(file, renderHtml(r));
      const open = !v["no-open"] && !process.env.CI && Boolean(process.stdout.isTTY);
      process.stderr.write(`${green("✔")} HTML report ${open ? "opened" : "written"}: ${cyan(file)}\n`);
      if (open) openFile(file);
    }
  };

  switch (command) {
    case "analyze": {
      const r = await analyze({ ...common, findings: !v["no-findings"], trace: !(v["no-trace"] || v.fast) });
      out(r);
      return 0;
    }
    case "why": {
      const w = await why({ ...common, keepTrace: v.open });
      const r = report("why", { why: w });
      out(r);
      return 0;
    }
    case "snapshot": {
      const r = await snapshot({ ...common, ref: v.ref, why: v.why });
      if (v.out) {
        const file = path.resolve(cwd, v.out);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(r, null, 2) + "\n");
      }
      out(r);
      if (v.out) process.stderr.write(`${green("✔")} Snapshot written: ${cyan(v.out)}\n`);
      return 0;
    }
    case "compare": {
      const failOn = v["fail-on"] ?? cfg.failOn;
      if (rest.length >= 2) {
        if (rest.length > 2) fail("compare takes one git ref, or two snapshot files");
        const c = compareSnapshots(readSnapshot(cwd, rest[0]), readSnapshot(cwd, rest[1]), { baseLabel: path.basename(rest[0]), headLabel: path.basename(rest[1]), failOn });
        let budget: ReturnType<typeof checkBudget> | undefined;
        if (loaded?.config.budget) budget = checkBudget(c.head, loaded.config.budget, loaded.path);
        out(report("compare", { comparison: c, budget }));
        return c.failures.length || (budget && !budget.passed) ? 1 : 0;
      }
      const ref = rest[0] ?? fail("compare needs a git ref (typescript-perf compare origin/main) or two snapshots (typescript-perf compare base.json head.json)");
      if (/\.json$/i.test(ref) && existsSync(path.resolve(cwd, ref))) fail(`compare needs two snapshots: typescript-perf compare ${ref} <head.json>`);
      const c = await compare({ ...common, ref, why: v.why, failOn });
      let budget: ReturnType<typeof checkBudget> | undefined;
      if (loaded?.config.budget) budget = checkBudget(c.head, loaded.config.budget, loaded.path);
      const r = report("compare", { comparison: c, budget });
      out(r);
      return c.failures.length || (budget && !budget.passed) ? 1 : 0;
    }
    case "budget": {
      if (v.init) {
        const file = path.join(cwd, "typescript-perf.config.ts");
        if (existsSync(file) && !v.force) fail("typescript-perf.config.ts already exists (pass --force to overwrite)");
        const m = await measure(common);
        const config = initialBudget(m, resolveProject(cwd, common.project));
        writeFileSync(file, renderConfigFile(config));
        const r = report("budget", { measurement: m });
        spinner.stop();
        if (v.json) process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        else {
          const body = renderConfigFile(config).trimEnd().split("\n").map((l) => `  ${dim("│")} ${l}`).join("\n");
          process.stdout.write(`\n${green("✔")} ${bold("Wrote typescript-perf.config.ts")} ${dim(`from ${m.runs} runs of TypeScript ${m.compiler.version}, with a safety margin`)}\n\n${body}\n\n  ${dim("Counters +10%, check time +25%, memory +20%. Commit it, then run")} ${cyan("typescript-perf budget")} ${dim("in CI.")}\n\n`);
        }
        return 0;
      }
      if (!loaded?.config.budget) fail("no budget found. Run `typescript-perf budget --init` to create typescript-perf.config.ts.");
      const m = await measure(common);
      const b = checkBudget(m, loaded.config.budget, loaded.path);
      const r = report("budget", { budget: b });
      out(r);
      return b.passed ? 0 : 1;
    }
    case "ts7": {
      const t = await ts7Report({ ...common, tsc7: v.tsc7 });
      const r = report("ts7", { ts7: t });
      out(r);
      return 0;
    }
  }
  return 0;
}

main().then(
  // Exit only once stdout is flushed: on a pipe it can be asynchronous (macOS), and process.exit()
  // would cut a JSON report at the first 8 KB.
  (code) => process.stdout.write("", () => process.exit(code)),
  (e: Error) => {
    if (process.stderr.isTTY && !process.env.CI) process.stderr.write("\r\x1b[2K");
    fail(process.env.TYPESCRIPT_PERF_DEBUG ? (e.stack ?? e.message) : e.message);
  },
);
