import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { parseHelpFlags } from "./parse.js";
import { isNodeScript, run } from "./runner.js";
import type { CompilerCapabilities, CompilerInfo, Environment } from "./types.js";

/** Find the TypeScript compiler the project itself uses, so we measure what the team actually runs. */
export function detectCompiler(cwd: string, explicitBin?: string): CompilerInfo {
  if (explicitBin) return fromBin(path.resolve(cwd, explicitBin));
  const require = createRequire(path.join(cwd, "noop.js"));
  // The native preview first: a project that installed it means to use it.
  for (const pkg of ["@typescript/native-preview", "typescript"] as const) {
    try {
      const pkgJson = require.resolve(`${pkg}/package.json`);
      const dir = path.dirname(pkgJson);
      const meta = JSON.parse(readFileSync(pkgJson, "utf8"));
      const binRel = typeof meta.bin === "string" ? meta.bin : meta.bin?.tsgo ?? meta.bin?.tsc;
      if (binRel) return info(path.join(dir, binRel), meta.version, pkg);
    } catch {
      /* try next */
    }
  }
  const aliases = aliasedCompilers(cwd);
  if (aliases.length) {
    throw new Error(
      `No "typescript" package here, but TypeScript is installed under other names: ${aliases.map((a) => `${a.alias} (${a.compiler.version})`).join(", ")}. ` +
        `Choose one with --tsc, e.g. --tsc ${path.relative(cwd, aliases[0].compiler.bin)}`,
    );
  }
  throw new Error("No TypeScript compiler found. Install typescript in this project, or pass --tsc <path>.");
}

/**
 * Compilers installed under an npm alias ("typescript7": "npm:typescript@7..."):
 * dependencies whose installed package.json is named typescript or @typescript/native-preview.
 */
export function aliasedCompilers(cwd: string): { alias: string; compiler: CompilerInfo }[] {
  const out: { alias: string; compiler: CompilerInfo }[] = [];
  // The nearest package.json, from cwd upwards.
  let dir = path.resolve(cwd);
  while (!existsSync(path.join(dir, "package.json")) && dir !== path.dirname(dir)) dir = path.dirname(dir);
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    return out;
  }
  const require = createRequire(path.join(dir, "noop.js"));
  for (const alias of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (alias === "typescript" || alias === "@typescript/native-preview") continue;
    try {
      const pkgJson = require.resolve(`${alias}/package.json`);
      const meta = JSON.parse(readFileSync(pkgJson, "utf8"));
      if (meta.name !== "typescript" && meta.name !== "@typescript/native-preview") continue;
      const binRel = typeof meta.bin === "string" ? meta.bin : meta.bin?.tsgo ?? meta.bin?.tsc;
      if (binRel) out.push({ alias, compiler: { ...info(path.join(path.dirname(pkgJson), binRel), meta.version, "explicit") } });
    } catch {
      /* not installed or no package.json export */
    }
  }
  return out.sort((a, b) => a.compiler.major - b.compiler.major);
}

/** Every installed compiler: the project's own, and a TypeScript 7 if one is installed next to it. */
export function findCompilers(cwd: string): CompilerInfo[] {
  const require = createRequire(path.join(cwd, "noop.js"));
  const found: CompilerInfo[] = [];
  for (const pkg of ["typescript", "@typescript/native-preview"] as const) {
    try {
      const pkgJson = require.resolve(`${pkg}/package.json`);
      const meta = JSON.parse(readFileSync(pkgJson, "utf8"));
      const binRel = typeof meta.bin === "string" ? meta.bin : meta.bin?.tsgo ?? meta.bin?.tsc;
      if (binRel) found.push(info(path.join(path.dirname(pkgJson), binRel), meta.version, pkg));
    } catch {
      /* not installed */
    }
  }
  // TypeScript 7 installed side by side under an alias (e.g. "@typescript/native": "npm:typescript@7").
  for (const a of aliasedCompilers(cwd)) if (!found.some((f) => f.bin === a.compiler.bin)) found.push(a.compiler);
  return found;
}

/**
 * A compiler given by path (--tsc, --tsc7). The version comes from the compiler
 * itself (`tsc -v`). Only if that fails is it read from the package.json above
 * the real file: node_modules/.bin/tsc is a symlink, and walking up from the
 * link would find an unrelated package.json.
 */
function fromBin(bin: string): CompilerInfo {
  if (!existsSync(bin)) throw new Error(`Compiler not found: ${bin}`);
  const real = realpathSync(bin);
  const version = versionFromCli(real) ?? versionFromPackage(real) ?? "unknown";
  return info(real, version, "explicit");
}

/** "Version 7.0.2" from `tsc -v`, or undefined if the binary does not answer. */
export function versionFromCli(bin: string): string | undefined {
  try {
    const [cmd, args] = isNodeScript(bin) ? [process.execPath, [bin, "-v"]] : [bin, ["-v"]];
    const out = execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000, env: { ...process.env, NO_COLOR: "1" } });
    return out.match(/Version\s+(\d+\.\d+\.\d+[^\s]*)/)?.[1];
  } catch {
    return undefined;
  }
}

/** Version of the nearest package.json above the (real) compiler file that names a compiler package. */
function versionFromPackage(realBin: string): string | undefined {
  let dir = path.dirname(realBin);
  while (dir !== path.dirname(dir)) {
    const p = path.join(dir, "package.json");
    if (existsSync(p)) {
      try {
        const meta = JSON.parse(readFileSync(p, "utf8"));
        if (meta.version && (meta.name === "typescript" || meta.name === "@typescript/native-preview")) return meta.version;
      } catch {
        /* unreadable package.json: keep looking */
      }
    }
    dir = path.dirname(dir);
  }
  return undefined;
}

function info(bin: string, version: string, source: CompilerInfo["source"]): CompilerInfo {
  const major = Number(version.split(".")[0]) || 0;
  return { name: "typescript", version, major, bin, native: source === "@typescript/native-preview" || major >= 7, source };
}

const capabilityCache = new Map<string, CompilerCapabilities>();

/** Flags this compiler supports, from its own `--help --all`. */
export async function capabilities(c: CompilerInfo, cwd: string): Promise<CompilerCapabilities> {
  const cached = capabilityCache.get(c.bin);
  if (cached) return cached;
  const r = await run(c.bin, ["--help", "--all"], { cwd });
  const flags = parseHelpFlags(r.output);
  const caps: CompilerCapabilities = {
    checkers: flags.has("--checkers"),
    singleThreaded: flags.has("--singleThreaded"),
    builders: flags.has("--builders"),
    generateTrace: flags.has("--generateTrace"),
    explainFiles: flags.has("--explainFiles"),
  };
  capabilityCache.set(c.bin, caps);
  return caps;
}

/** Resolve the tsconfig to measure: --project, or tsconfig.json in cwd. */
export function resolveProject(cwd: string, project?: string): string {
  const p = project ?? "tsconfig.json";
  const abs = path.resolve(cwd, p);
  const file = existsSync(abs) && !abs.endsWith(".json") ? path.join(abs, "tsconfig.json") : abs;
  if (!existsSync(file)) throw new Error(`No tsconfig found at ${path.relative(cwd, file) || file}. Pass --project <path>.`);
  return path.relative(cwd, file) || "tsconfig.json";
}

export interface EffectiveConfig {
  compilerOptions: Record<string, unknown>;
  files?: string[];
  include?: string[];
  exclude?: string[];
  references?: { path: string }[];
}

/** The resolved tsconfig, as the compiler sees it (`--showConfig`). */
export async function showConfig(c: CompilerInfo, cwd: string, project: string): Promise<EffectiveConfig> {
  const r = await run(c.bin, ["-p", project, "--showConfig"], { cwd });
  const start = r.output.indexOf("{");
  try {
    const parsed = JSON.parse(r.output.slice(start));
    return { compilerOptions: parsed.compilerOptions ?? {}, files: parsed.files, include: parsed.include, exclude: parsed.exclude, references: parsed.references };
  } catch {
    return { compilerOptions: {} };
  }
}

/** Referenced tsconfigs (absolute paths), for `tsc -b` style projects. */
export function referencedProjects(cwd: string, project: string, config: EffectiveConfig): string[] {
  const base = path.dirname(path.resolve(cwd, project));
  return (config.references ?? []).map((r) => {
    const p = path.resolve(base, r.path);
    return p.endsWith(".json") ? p : path.join(p, "tsconfig.json");
  });
}

/** A solution-style tsconfig: no files of its own, only references. */
export function isSolution(config: EffectiveConfig): boolean {
  return (config.references?.length ?? 0) > 0 && (config.files?.length ?? 0) === 0 && !(config.include?.length);
}

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

export function detectPackageManager(cwd: string): PackageManager {
  let dir = path.resolve(cwd);
  while (true) {
    if (existsSync(path.join(dir, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync(path.join(dir, "yarn.lock"))) return "yarn";
    if (existsSync(path.join(dir, "bun.lockb")) || existsSync(path.join(dir, "bun.lock"))) return "bun";
    if (existsSync(path.join(dir, "package-lock.json"))) return "npm";
    const parent = path.dirname(dir);
    if (parent === dir) return "npm";
    dir = parent;
  }
}

export function dedupeCommand(pm: PackageManager): string {
  return pm === "pnpm" ? "pnpm dedupe" : pm === "yarn" ? "yarn dedupe" : pm === "bun" ? "bun install (then check bun.lock for duplicates)" : "npm dedupe";
}

export function environment(): Environment {
  const cpus = os.cpus();
  return {
    node: process.version,
    platform: `${os.type()} ${os.release()}`,
    arch: process.arch,
    cpus: cpus.length,
    cpuModel: cpus[0]?.model.trim() ?? "unknown",
    memoryGB: Math.round(os.totalmem() / 1073741824),
    ci: Boolean(process.env.CI),
  };
}
