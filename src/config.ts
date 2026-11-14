import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { run } from "./runner.js";
import { makeTempDir } from "./tempcopy.js";
import type { CompilerInfo, TypeScriptPerfConfig } from "./types.js";

/** Typed helper for typescript-perf.config.ts. Returns its argument unchanged. */
export function defineConfig(config: TypeScriptPerfConfig): TypeScriptPerfConfig {
  return config;
}

export const CONFIG_FILES = ["typescript-perf.config.ts", "typescript-perf.config.mts", "typescript-perf.config.mjs", "typescript-perf.config.js"];

export interface LoadedConfig {
  path: string;
  config: TypeScriptPerfConfig;
}

/**
 * typescript-perf.config.{ts,mts,mjs,js}, or the "typescript-perf" field of package.json.
 * A TypeScript config is transpiled with the project's own compiler (CLI only,
 * so it works on Node 20 and with TypeScript 7), and its `import "typescript-perf"`
 * is pointed at this copy of typescript-perf.
 */
export async function loadConfig(cwd: string, compiler?: CompilerInfo): Promise<LoadedConfig | null> {
  for (const name of CONFIG_FILES) {
    const file = path.join(cwd, name);
    if (!existsSync(file)) continue;
    if (/\.m?js$/.test(name)) return { path: file, config: await importDefault(file) };
    if (!compiler) throw new Error(`${name} needs a TypeScript compiler to be read`);
    return { path: file, config: await importTs(file, compiler) };
  }
  const pkg = path.join(cwd, "package.json");
  if (existsSync(pkg)) {
    const json = JSON.parse(readFileSync(pkg, "utf8"));
    const field = json["typescript-perf"];
    if (field && typeof field === "object") return { path: `${pkg}#typescript-perf`, config: field };
  }
  return null;
}

async function importDefault(file: string): Promise<TypeScriptPerfConfig> {
  const mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
  const config = mod.default ?? mod.config;
  if (!config || typeof config !== "object") throw new Error(`${path.basename(file)} must export a config object as default`);
  return config as TypeScriptPerfConfig;
}

async function importTs(file: string, compiler: CompilerInfo): Promise<TypeScriptPerfConfig> {
  const tmp = makeTempDir("config");
  try {
    const src = path.join(tmp.dir, "typescript-perf.config.mts");
    copyFileSync(file, src);
    await run(
      compiler.bin,
      [src, "--outDir", tmp.dir, "--module", "esnext", "--target", "es2022", "--moduleResolution", "bundler", "--noResolve", "--skipLibCheck", "--pretty", "false"],
      { cwd: tmp.dir },
    );
    const out = readdirSync(tmp.dir).find((f) => f.endsWith(".mjs"));
    if (!out) throw new Error(`could not transpile ${path.basename(file)}`);
    const outPath = path.join(tmp.dir, out);
    const self = pathToFileURL(fileURLToPath(new URL("./index.js", import.meta.url))).href;
    const code = readFileSync(outPath, "utf8").replace(/from\s+["']typescript-perf["']/g, `from "${self}"`);
    writeFileSync(outPath, code);
    return await importDefault(outPath);
  } finally {
    tmp.dispose();
  }
}

/** The config file `typescript-perf budget --init` writes. */
export function renderConfigFile(config: TypeScriptPerfConfig): string {
  const lines = ['import { defineConfig } from "typescript-perf";', "", "export default defineConfig({"];
  if (config.project) lines.push(`  project: ${JSON.stringify(config.project)},`);
  if (config.runs) lines.push(`  runs: ${config.runs},`);
  lines.push("  budget: {");
  for (const [k, v] of Object.entries(config.budget ?? {})) {
    lines.push(typeof v === "number" ? `    ${k}: ${v},` : `    ${k}: { max: ${v.max}${v.tolerance !== undefined ? `, tolerance: ${v.tolerance}` : ""} },`);
  }
  lines.push("  },", "});", "");
  return lines.join("\n");
}
