// Generates the test fixtures in tests/fixtures/: small projects with known
// costs, one per behaviour typescript-perf must get right. Deterministic: running it
// twice gives the same files. `node scripts/make-fixtures.mjs`
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures");

function write(rel, content) {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
}
const json = (o) => o;
const range = (n) => Array.from({ length: n }, (_, i) => i);

for (const dir of ["mapped-as", "barrel", "lib-dts", "dts-only", "next-like", "errors", "references", "ts7-options", "ci-mini", "ci-mini.pr-recursive", "ci-mini.pr-neutral", "ci-mini.pr-feature"]) {
  rmSync(path.join(root, dir), { recursive: true, force: true });
}

/* 1. mapped-as: the Lab #001 pattern. Event names come from a mapped type with
   an `as` clause over every settings path, indexed at each call site. */
{
  const d = "mapped-as";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", allowImportingTsExtensions: true, types: [] }, include: ["src"] }));
  const sections = range(10).map((s) => `  section${s}: {\n${range(8).map((g) => `    group${g}: {\n${range(6).map((k) => `      key${k}: ${k % 2 ? "number" : "string"};`).join("\n")}\n    };`).join("\n")}\n  };`);
  write(`${d}/src/config.ts`, `export interface Config {\n${sections.join("\n")}\n}\n`);
  write(`${d}/src/paths.ts`, `export type Paths<T> = T extends object\n  ? { [K in keyof T & string]: T[K] extends object ? \`\${K}.\${Paths<T[K]>}\` : K }[keyof T & string]\n  : never;\n\nexport type PathValue<T, P extends string> = P extends \`\${infer K}.\${infer Rest}\`\n  ? K extends keyof T ? PathValue<T[K], Rest> : never\n  : P extends keyof T ? T[P] : never;\n`);
  write(`${d}/src/events.ts`, `import type { Config } from "./config.ts";\nimport type { PathValue, Paths } from "./paths.ts";\n\n// One event per setting, e.g. "section0.group1.key2:changed".\nexport type SettingsEvents = {\n  [P in Paths<Config> as \`\${P}:changed\`]: (value: PathValue<Config, P>) => void;\n};\n\nexport function on<E extends keyof SettingsEvents>(event: E, handler: SettingsEvents[E]): void {\n  void event; void handler;\n}\n`);
  const calls = [];
  for (const s of range(10)) for (const g of range(8)) for (const k of range(6)) calls.push(`on("section${s}.group${g}.key${k}:changed", (v) => { void v; });`);
  write(`${d}/src/listeners.ts`, `import { on } from "./events.ts";\n\n${calls.join("\n")}\n`);
}

/* 2. barrel: the app imports one helper through an index that re-exports
   forty modules, so all forty are loaded and checked. */
{
  const d = "barrel";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", types: [] }, include: ["src/app.ts"] }));
  for (const i of range(40)) {
    const fields = range(30).map((f) => `  field${f}: ${f % 3 ? "string" : "number"};`).join("\n");
    // Each module builds a 1,000-member template literal union and checks values against it,
    // so loading a module costs a few milliseconds of real checking.
    const parts = ["a", "b", "c"].map((p) => range(10).map((n) => `"${p}${i}_${n}"`).join(" | "));
    const values = range(60).map((n) => `"a${i}_${n % 10}-b${i}_${(n * 3) % 10}-c${i}_${(n * 7) % 10}"`).join(", ");
    write(`${d}/src/lib/module${i}.ts`, `export interface Model${i} {\n${fields}\n}\nexport type Partial${i} = { [K in keyof Model${i}]?: Model${i}[K] };\nexport function make${i}(input: Partial${i}): Model${i} {\n  return input as Model${i};\n}\ntype A${i} = ${parts[0]};\ntype B${i} = ${parts[1]};\ntype C${i} = ${parts[2]};\nexport type Key${i} = \`\${A${i}}-\${B${i}}-\${C${i}}\`;\nexport const keys${i}: Key${i}[] = [${values}];\nexport type Pairs${i} = { [K in Key${i} as \`on_\${K}\`]: K };\nexport const pick${i} = <K extends Key${i}>(k: K): Pairs${i}[\`on_\${K}\`] => k as never;\n${range(20).map((n) => `export const p${i}_${n} = pick${i}("a${i}_${n % 10}-b${i}_0-c${i}_1");`).join("\n")}\n`);
  }
  write(`${d}/src/lib/index.ts`, range(40).map((i) => `export * from "./module${i}";`).join("\n") + "\n");
  write(`${d}/src/app.ts`, `import { make0 } from "./lib";\n\nexport const value = make0({ field0: 1 });\n`);
}

/* 3. lib-dts: most of the cost is in declaration files under node_modules
   (skipLibCheck saves it), two copies of the same package (duplicate
   packages), and @types packages loaded implicitly on TypeScript 5. */
{
  const d = "lib-dts";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", typeRoots: ["./node_modules/@types"] }, include: ["src"] }));
  const heavy = [
    `export type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";`,
    `export type Code = \`\${Digit}\${Digit}\${Digit}\`;`,
    `export type Deep<T, N extends unknown[] = []> = N["length"] extends 12 ? T : { value: T; next: Deep<[T, ...N], [...N, unknown]> };`,
    `export type Keys<T> = { [K in keyof T as \`get\${Capitalize<string & K>}\`]: () => T[K] };`,
    ...range(160).map((i) => `export declare const item${i}: Deep<{ id${i}: Code; tag: "t${i}" }> & Keys<{ alpha${i}: string; beta${i}: number; gamma${i}: boolean }>;`),
    ...range(80).map((i) => `export declare function check${i}<T extends Code>(code: T): T extends \`\${infer A}\${infer B}\${infer C}\` ? [A, B, C] : never;`),
  ];
  write(`${d}/node_modules/heavy-types/package.json`, json({ name: "heavy-types", version: "1.0.0", types: "index.d.ts" }));
  write(`${d}/node_modules/heavy-types/index.d.ts`, heavy.join("\n") + "\n");
  for (const [owner, version] of [["pkg-a", "1.0.0"], ["pkg-b", "2.0.0"]]) {
    write(`${d}/node_modules/${owner}/package.json`, json({ name: owner, version: "1.0.0", types: "index.d.ts" }));
    write(`${d}/node_modules/${owner}/index.d.ts`, `import type { Shape } from "shared-shapes";\nexport declare const shape: Shape;\n`);
    write(`${d}/node_modules/${owner}/node_modules/shared-shapes/package.json`, json({ name: "shared-shapes", version, types: "index.d.ts" }));
    write(`${d}/node_modules/${owner}/node_modules/shared-shapes/index.d.ts`, `export interface Shape {\n${range(60).map((f) => `  edge${f}: { x: number; y: number; label: string };`).join("\n")}\n}\n`);
  }
  for (const t of ["alpha", "beta", "gamma", "delta"]) {
    write(`${d}/node_modules/@types/${t}/package.json`, json({ name: `@types/${t}`, version: "1.0.0", types: "index.d.ts" }));
    write(`${d}/node_modules/@types/${t}/index.d.ts`, `declare const ${t}Global: { name: "${t}" };\n`);
  }
  write(`${d}/src/index.ts`, `import { item0, check0 } from "heavy-types";\nimport { shape as a } from "pkg-a";\nimport { shape as b } from "pkg-b";\n\nexport const used = [item0.value.id0, check0("123"), a.edge0.x, b.edge0.y];\n`);
}

/* 4. dts-only: a type library whose own sources are .d.ts files, like
   type-fest. skipLibCheck would stop checking the library itself, so it must
   never be suggested. */
{
  const d = "dts-only";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", types: [] }, include: ["index.d.ts", "source"] }));
  write(`${d}/package.json`, json({ name: "dts-only-fixture", version: "0.0.0", types: "index.d.ts", private: true }));
  for (const i of range(30)) {
    write(`${d}/source/type${i}.d.ts`, `export type Join${i}<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : \`\${H}\${S}\${Join${i}<R, S>}\` : "";\nexport type Sample${i} = Join${i}<["a${i}", "b", "c", "d", "e", "f", "g", "h"], "-">;\nexport declare const sample${i}: Sample${i};\n`);
  }
  write(`${d}/index.d.ts`, range(30).map((i) => `export * from "./source/type${i}";`).join("\n") + "\n");
}

/* 5. next-like: a Next.js-shaped project. incremental is on (typescript-perf must
   measure with --incremental false), .next/types is part of the program on
   purpose, and a dist/ folder of build output is matched by include. */
{
  const d = "next-like";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, incremental: true, target: "es2022", module: "esnext", moduleResolution: "bundler", jsx: "preserve", types: [] }, include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", ".next/dev/types/**/*.ts"], exclude: ["node_modules"] }));
  // Next.js 16 writes route types to .next/dev/types and includes them on purpose: never "build output".
  write(`${d}/.next/dev/types/routes.d.ts`, `export type AppRoutes = "/" | "/about" | "/pricing";\n`);
  write(`${d}/next-env.d.ts`, `/// <reference types="./app/globals" />\n`);
  write(`${d}/app/globals.d.ts`, `declare const __NEXT_ROUTE__: string;\n`);
  write(`${d}/app/page.tsx`, `export default function Page(): string {\n  return __NEXT_ROUTE__;\n}\n`);
  for (const r of ["", "about", "pricing"]) {
    const up = r ? "../../../../" : "../../../";
    write(`${d}/.next/types/app/${r ? r + "/" : ""}page.ts`, `import type * as Entry from "${up}app/page.js";\ntype Check = typeof Entry.default;\nexport type Route${r ? r[0].toUpperCase() + r.slice(1) : "Home"} = Check;\n`);
  }
  // Build output that include matches: declarations whose types are expensive to resolve.
  for (const i of range(8)) {
    const parts = ["x", "y", "z"].map((p) => range(12).map((n) => `"${p}${i}_${n}"`).join(" | "));
    write(`${d}/dist/chunk${i}.d.ts`, `type X${i} = ${parts[0]};\ntype Y${i} = ${parts[1]};\ntype Z${i} = ${parts[2]};\nexport type Route${i} = \`/\${X${i}}/\${Y${i}}/\${Z${i}}\`;\nexport type Handlers${i} = { [R in Route${i} as \`get \${R}\`]: (route: R) => void };\nexport interface Chunk${i} {\n${range(40).map((f) => `  part${f}: Handlers${i}[\`get /x${i}_${f % 12}/y${i}_${(f * 5) % 12}/z${i}_${(f * 7) % 12}\`];`).join("\n")}\n}\n`);
  }
}

/* 6. errors: the project has type errors of its own. skipLibCheck must be
   verified with byte-identical diagnostics. */
{
  const d = "errors";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", types: [] }, include: ["src"] }));
  const heavy = range(200).map((i) => `export declare const item${i}: { [K in \`k\${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}\${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}\`]: { id: K; n: ${i} } };`);
  write(`${d}/node_modules/heavy-types/package.json`, json({ name: "heavy-types", version: "1.0.0", types: "index.d.ts" }));
  write(`${d}/node_modules/heavy-types/index.d.ts`, heavy.join("\n") + "\n");
  write(`${d}/src/index.ts`, `import { item0 } from "heavy-types";\n\nexport const id: number = item0.k00.id;\nexport const label: string = 42;\nexport function twice(n: number): number {\n  return n * "2";\n}\n`);
}

/* 7. references: a solution tsconfig with two composite projects, built with
   tsc -b. typescript-perf measures each one and gives a total. */
{
  const d = "references";
  write(`${d}/tsconfig.json`, json({ files: [], references: [{ path: "./packages/core" }, { path: "./packages/app" }] }));
  const base = { composite: true, strict: true, target: "es2022", module: "esnext", moduleResolution: "bundler", declaration: true, types: [] };
  write(`${d}/packages/core/tsconfig.json`, json({ compilerOptions: { ...base, outDir: "dist", rootDir: "src" }, include: ["src"] }));
  write(`${d}/packages/core/src/index.ts`, `export interface User {\n  id: string;\n  name: string;\n}\nexport function greet(u: User): string {\n  return \`Hello \${u.name}\`;\n}\n`);
  write(`${d}/packages/app/tsconfig.json`, json({ compilerOptions: { ...base, outDir: "dist", rootDir: "src", paths: { "@fixture/core": ["../core/src/index.ts"] } }, include: ["src"], references: [{ path: "../core" }] }));
  write(`${d}/packages/app/src/main.ts`, `import { greet } from "@fixture/core";\n\nexport const message = greet({ id: "1", name: "Ada" });\n`);
}

/* 8. ts7-options: options that TypeScript 7 no longer accepts (detected from
   the compilers' own diagnostics, never from a hard-coded list). */
{
  const d = "ts7-options";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es5", module: "commonjs", moduleResolution: "node", baseUrl: ".", types: [] }, include: ["src"] }));
  write(`${d}/src/index.ts`, `export const values = [1, 2, 3].map((n) => n * 2);\n`);
}

/* 9. ci-mini: a small application, and two pull requests against it, as overlays
   (files to copy over the base). "pr-recursive" adds a recursive conditional type
   that builds every dotted path of the settings: the CI mode must catch it.
   "pr-neutral" renames, comments and adds a plain function: it must not.
   "pr-feature" adds an ordinary module: more than 5% of this small project, and still not a regression. */
{
  const d = "ci-mini";
  write(`${d}/tsconfig.json`, json({ compilerOptions: { strict: true, noEmit: true, target: "es2022", lib: ["es2022"], module: "esnext", moduleResolution: "bundler", allowImportingTsExtensions: true, types: [] }, include: ["src"] }));
  write(`${d}/.gitignore`, "node_modules/\n");
  const leaf = (k) => ["string", "number", "boolean"][k % 3];
  const sections = ["account", "billing", "editor", "notifications", "privacy", "appearance"].map(
    (s) => `  ${s}: {\n${range(5).map((g) => `    group${g}: {\n${range(5).map((k) => `      option${k}: ${leaf(g + k)};`).join("\n")}\n    };`).join("\n")}\n  };`,
  );
  write(`${d}/src/settings.ts`, `export interface Settings {\n${sections.join("\n")}\n}\n`);
  write(
    `${d}/src/store.ts`,
    `import type { Settings } from "./settings.ts";\n\n// Reads one section of the settings.\nexport function section<K extends keyof Settings>(settings: Settings, key: K): Settings[K] {\n  return settings[key];\n}\n\nexport function isEnabled(settings: Settings): boolean {\n  const group = settings.notifications.group0;\n  return group.option2 === true;\n}\n`,
  );
  write(
    `${d}/src/index.ts`,
    `import type { Settings } from "./settings.ts";\nimport { isEnabled, section } from "./store.ts";\n\nexport function summary(settings: Settings): string {\n  const editor = section(settings, "editor");\n  return \`\${editor.group0.option0} \${isEnabled(settings) ? "on" : "off"}\`;\n}\n`,
  );

  // The pull request with the costly type: every path of Settings ("editor.group0.option1"),
  // then the type of the value at each path, used at 40 call sites.
  const r = "ci-mini.pr-recursive";
  write(
    `${r}/src/paths.ts`,
    `import type { Settings } from "./settings.ts";\n\nexport type Paths<T> = T extends object\n  ? { [K in keyof T & string]: T[K] extends object ? K | \`\${K}.\${Paths<T[K]>}\` : K }[keyof T & string]\n  : never;\n\nexport type ValueAt<T, P extends string> = P extends \`\${infer K}.\${infer Rest}\`\n  ? K extends keyof T ? ValueAt<T[K], Rest> : never\n  : P extends keyof T ? T[P] : never;\n\nexport type SettingPath = Paths<Settings>;\n\nexport function read<P extends SettingPath>(settings: Settings, path: P): ValueAt<Settings, P> {\n  let value: unknown = settings;\n  for (const key of path.split(".")) value = (value as Record<string, unknown>)[key];\n  return value as ValueAt<Settings, P>;\n}\n`,
  );
  const reads = range(40).map((i) => {
    const s = ["account", "billing", "editor", "notifications", "privacy", "appearance"][i % 6];
    return `  read(settings, "${s}.group${i % 5}.option${(i * 3) % 5}"),`;
  });
  write(`${r}/src/index.ts`, `import type { Settings } from "./settings.ts";\nimport { read } from "./paths.ts";\nimport { isEnabled, section } from "./store.ts";\n\nexport function summary(settings: Settings): string {\n  const editor = section(settings, "editor");\n  return \`\${editor.group0.option0} \${isEnabled(settings) ? "on" : "off"}\`;\n}\n\nexport const everything = (settings: Settings) => [\n${reads.join("\n")}\n];\n`);

  // The neutral pull request: a rename, a comment, and one plain function.
  const n = "ci-mini.pr-neutral";
  write(
    `${n}/src/store.ts`,
    `import type { Settings } from "./settings.ts";\n\n// Reads one section of the settings. The key is checked by the compiler.\nexport function section<K extends keyof Settings>(settings: Settings, key: K): Settings[K] {\n  return settings[key];\n}\n\nexport function isEnabled(settings: Settings): boolean {\n  const notifications = settings.notifications.group0;\n  return notifications.option2 === true;\n}\n\nexport function label(name: string, count: number): string {\n  return \`\${name} (\${count})\`;\n}\n`,
  );

  // The ordinary pull request: an interface, Partial, Pick and five functions. On a project this small
  // it is more than 5% of the types and of the instantiations: the absolute floors are what lets it pass.
  write(
    `ci-mini.pr-feature/src/profile.ts`,
    `import type { Settings } from "./settings.ts";\nimport { section } from "./store.ts";\n\nexport interface Profile {\n  id: string;\n  name: string;\n  tags: string[];\n  preferences: Partial<Settings["appearance"]>;\n}\n\nexport type ProfilePatch = Partial<Pick<Profile, "name" | "tags" | "preferences">>;\n\nexport function update(profile: Profile, patch: ProfilePatch): Profile {\n  return { ...profile, ...patch, tags: [...new Set([...profile.tags, ...(patch.tags ?? [])])] };\n}\n\nexport function byName(profiles: Profile[]): Map<string, Profile> {\n  return new Map(profiles.map((p) => [p.name, p] as const));\n}\n\nexport function theme(settings: Settings, profile: Profile): Readonly<Settings["appearance"]> {\n  return { ...section(settings, "appearance"), ...profile.preferences };\n}\n\nexport const names = (profiles: Profile[]): string[] => profiles.filter((p) => p.tags.length > 0).map((p) => p.name).sort();\n`,
  );
}

console.log(`fixtures written to ${root}`);
