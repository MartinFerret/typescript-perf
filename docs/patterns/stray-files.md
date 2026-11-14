# stray-files

**Finding:** build output files are part of the program.

## What it is

A broad `"include"` (or none at all) can pull your own build output back into the program: `dist/**/*.d.ts`, `build/`, `out/`, the folder set in `outDir` or `declarationDir`. Those files are generated from your sources, so checking them costs time and can report the same error twice.

## How typescript-perf detects it

From `--explainFiles`: files matched by an include pattern that live in `outDir`, `declarationDir`, or a conventional build or cache folder (`dist`, `build`, `out`, `coverage`, `.next`, `.turbo`, `.output`). A folder that an `include` pattern names explicitly is never flagged: it was put there on purpose. That covers Next.js, which adds `.next/types/**/*.ts` (and `.next/dev/types/**/*.ts` since Next.js 16) so that route types are checked.

Then it verifies. typescript-perf writes a **temporary** tsconfig in the system temp folder. It `extends` yours and adds those folders to `exclude`, then the project is measured with it. Your files are never modified. **Verified** means a gain outside the noise and byte-identical diagnostics. If the exclude changes nothing measurable, the finding is dropped.

## Fix

```jsonc
// tsconfig.json
{ "exclude": ["node_modules", "dist"] }
```

Setting `exclude` replaces the default, so keep `node_modules` in the list.

Lab: [001: typed events](https://martinferret.github.io/typescript-performance-lab/experiments/001-typed-events/)
