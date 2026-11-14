# implicit-types

**Finding:** `@types` packages are loaded without being used.

## What it is

When `"types"` is not set, TypeScript 5 and earlier add **every** package under `node_modules/@types` to the program: `@types/jest` in a web app, `@types/node` in a browser bundle, the `@types` that one of your dev tools pulled in. TypeScript 6 changed the default of `types` to `[]`, so this finding only applies to TypeScript 5 and earlier.

## How typescript-perf detects it

From the compiler's own `--explainFiles` output: each such package appears as `Entry point for implicit type library '<name>'`. Only packages that nothing else brings in are counted: if your code imports `react`, or another package references `node`, they are used. typescript-perf reports the finding when at least 2 unused packages are included this way and `types` is not set. When a trace is available, the time spent checking their entry files is added to the evidence.

Then it tries the fix. The project is measured again with `--types` set to the packages the program does use (on the command line, nothing written).

- **Verified**: faster outside the noise, and the compiler's diagnostics are byte-identical. The fix is that exact list.
- **Rejected**: new errors appear, because a global from one of those packages is used without an import (for example `describe` from `@types/jest`). Add that package to the list.
- **No gain**: the packages are loaded but cost nothing measurable. The check is listed under "Already fine".

## Fix

```jsonc
// tsconfig.json
{ "compilerOptions": { "types": ["node"] } }
```

List the packages whose globals you use. Then run `tsc` again: a missing global shows up as an error such as `Cannot find name 'describe'`.
