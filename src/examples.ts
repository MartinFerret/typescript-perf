import type { Finding, FindingId, PatternId } from "./types.js";

/* Before/after code for each finding and pattern: what the fix looks like in
   real code. Shown in the terminal (compact) and in the HTML report. */

export interface Example {
  /** Short label of the file the change goes in. */
  file: string;
  lang: "json" | "ts" | "sh";
  before?: string;
  after: string;
}

const EXAMPLES: Record<FindingId | PatternId, Example> = {
  "skip-lib-check": { file: "tsconfig.json", lang: "json", after: '{\n  "compilerOptions": {\n    "skipLibCheck": true\n  }\n}' },
  "implicit-types": { file: "tsconfig.json", lang: "json", after: '{\n  "compilerOptions": {\n    "types": ["node"]\n  }\n}' },
  "stray-files": { file: "tsconfig.json", lang: "json", after: '{\n  "exclude": ["node_modules", "dist"]\n}' },
  "barrel-imports": {
    file: "src/app.ts",
    lang: "ts",
    before: 'import { formatDate } from "./utils";',
    after: 'import { formatDate } from "./utils/date";',
  },
  "barrel-reexports": {
    file: "src/app.ts",
    lang: "ts",
    before: 'import { formatDate } from "./utils";',
    after: 'import { formatDate } from "./utils/date";',
  },
  "duplicate-packages": { file: "terminal", lang: "sh", after: "npm dedupe" },
  "explicit-return-types": {
    file: "src/store.ts",
    lang: "ts",
    before: "export const createStore = (init: State) => ({ /* … */ });",
    after: "export interface Store { /* … */ }\nexport const createStore = (init: State): Store => ({ /* … */ });",
  },
  checkers: { file: "terminal", lang: "sh", after: "tsc --checkers 8" },
  "mapped-type-as-remap": {
    file: "src/events.ts",
    lang: "ts",
    before:
      "type Events = {\n  [P in Paths<Config> as `${P}:changed`]: (v: Get<Config, P>) => void;\n};\n" +
      "declare function on<E extends keyof Events>(event: E, cb: Events[E]): void;",
    after: "declare function on<P extends Paths<Config>>(\n  event: `${P}:changed`, cb: (v: Get<Config, P>) => void,\n): void;",
  },
  "recursive-conditional": {
    file: "src/types.ts",
    lang: "ts",
    before: "type Paths<T> = T extends object\n  ? { [K in keyof T & string]: K | `${K}.${Paths<T[K]>}` }[keyof T & string]\n  : never;",
    after:
      "type Paths<T, D extends unknown[] = []> = D[\"length\"] extends 5 ? never : T extends object\n" +
      "  ? { [K in keyof T & string]: K | `${K}.${Paths<T[K], [...D, 0]>}` }[keyof T & string]\n  : never;",
  },
  "template-literal-union": {
    file: "src/routes.ts",
    lang: "ts",
    before: "type Route = `/${Locale}/${Section}/${Page}`; // thousands of members",
    after: 'type Route = string & { readonly __brand: "Route" };\nconst route = (s: string): Route => s as Route; // validate at runtime',
  },
  variance: {
    file: "src/store.ts",
    lang: "ts",
    before: "interface Store<S> { get(): S; set(s: S): void }",
    after: "interface Store<in out S> { get(): S; set(s: S): void } // only if you are sure",
  },
};

export function exampleFor(id: FindingId | PatternId): Example {
  return EXAMPLES[id];
}

/** The fix of a finding as code: its machine-applicable patch when there is one, else the generic example. */
export function solutionFor(f: Finding): Example {
  const p = f.patch;
  const tsconfig = f.fix.match(/in (\S*tsconfig[^\s]*\.json)/)?.[1] ?? "tsconfig.json";
  if (p?.compilerOptions) {
    const lines = Object.entries(p.compilerOptions).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
    return { file: tsconfig, lang: "json", after: `{\n  "compilerOptions": {\n${lines.join(",\n")}\n  }\n}` };
  }
  if (p?.exclude) {
    return { file: tsconfig, lang: "json", after: `{\n  "exclude": [${["node_modules", ...p.exclude].map((e) => JSON.stringify(e)).join(", ")}]\n}` };
  }
  if (p?.command) return { file: "terminal", lang: "sh", after: p.command };
  return EXAMPLES[f.id];
}
