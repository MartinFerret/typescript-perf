import { spawn } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";

export interface RunResult {
  /** stdout and stderr, in arrival order. */
  output: string;
  code: number | null;
  wallMs: number;
}

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Kill the process after this many milliseconds (default: no limit). */
  timeoutMs?: number;
}

/** Node launchers (typescript/bin/tsc, tsgo.js) run with the current Node; native binaries run directly. */
export function isNodeScript(bin: string): boolean {
  if (/\.(c|m)?js$/.test(bin)) return true;
  try {
    const fd = openSync(bin, "r");
    const buf = Buffer.alloc(128);
    readSync(fd, buf, 0, 128, 0);
    closeSync(fd);
    const head = buf.toString("utf8");
    return head.startsWith("#!") && head.split("\n")[0].includes("node");
  } catch {
    return false;
  }
}

/** Run a compiler (or any tool) and collect its output. */
export function run(bin: string, args: string[], o: RunOptions): Promise<RunResult> {
  const [cmd, argv] = isNodeScript(bin) ? [process.execPath, [bin, ...args]] : [bin, args];
  return spawnCollect(cmd, argv, o);
}

/** Run a command found on PATH (git, npm...). */
export function runCommand(cmd: string, args: string[], cwd: string): Promise<RunResult> {
  return spawnCollect(cmd, args, { cwd });
}

/**
 * Child processes get plain-text output: a FORCE_COLOR meant for typescript-perf's own
 * display (common in CI) would make tsc colorize --help and --explainFiles.
 */
function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { FORCE_COLOR: _f, ...rest } = env;
  return { ...rest, NO_COLOR: "1" };
}

/** Remove ANSI escape sequences, in case a tool colors its output anyway. */
export const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, "");

function spawnCollect(cmd: string, argv: string[], o: RunOptions): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(cmd, argv, { cwd: o.cwd, env: childEnv(o.env ?? process.env), stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => chunks.push(d));
    child.stderr.on("data", (d: Buffer) => chunks.push(d));
    const timer = o.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), o.timeoutMs) : undefined;
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ output: stripAnsi(Buffer.concat(chunks).toString("utf8")), code, wallMs: performance.now() - started });
    });
  });
}

/** TypeScript 5/6 run on Node: V8 prints one of these when the heap limit is reached. */
const hitNodeHeapLimit = (output: string): boolean => /JavaScript heap out of memory|Reached heap limit/i.test(output);

/**
 * Whether a compiler run ended because it ran out of memory: Node's heap limit (TypeScript 5/6),
 * the Go runtime failing to allocate (TypeScript 7), or the process being killed by a signal,
 * which is what the operating system does to a process that exhausts memory.
 */
export function ranOutOfMemory(r: Pick<RunResult, "output" | "code">): boolean {
  return hitNodeHeapLimit(r.output) || /fatal error: runtime: out of memory|cannot allocate memory/i.test(r.output) || r.code === null;
}

/**
 * A readable error for a compiler run that produced nothing usable. Out-of-memory
 * crashes get the fix (a larger Node heap through NODE_OPTIONS, which typescript-perf
 * passes on): typescript-perf never raises the heap itself, so it measures what your tsc does.
 */
export function compilerFailure(what: string, r: Pick<RunResult, "output" | "code">): Error {
  if (hitNodeHeapLimit(r.output)) {
    return new Error(
      `${what}: the compiler ran out of memory (it hit Node's heap limit).\n` +
        `Run with a larger heap, as your own tsc needs it too, e.g.:\n  NODE_OPTIONS=--max-old-space-size=8192 npx typescript-perf ...`,
    );
  }
  if (r.code === null) return new Error(`${what}: the compiler was killed (out of memory or a signal). Last output:\n${r.output.slice(-1500)}`);
  return new Error(`${what} (exit code ${r.code}). Output:\n${r.output.slice(0, 2000)}`);
}
