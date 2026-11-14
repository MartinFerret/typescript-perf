# skip-lib-check

**Finding:** declaration files are type-checked on every run.

## What it is

Without `"skipLibCheck": true`, the compiler type-checks every `.d.ts` file it loads: the TypeScript `lib` files, `@types/*`, and the declarations shipped by every package you import. You cannot fix errors in them, and they rarely change, but they are checked again on every run.

## How typescript-perf detects it

typescript-perf does not guess from the number of `.d.ts` files. It re-measures:

1. The project is measured as usual (N runs, median, min and max).
2. It is measured again with `--skipLibCheck` on the command line. Nothing is written to your tsconfig.
3. The finding is reported only if the gain is at least 10%.

It is **Verified** only when every run with `--skipLibCheck` is faster than every run without it (the gain is outside the noise) **and** the compiler's diagnostics are byte-identical. If an error in a `.d.ts` would disappear, the finding is **Rejected** and says how many diagnostics change.

It is never reported:

- when your tsconfig sets `skipLibCheck` at all. `false` is a decision: type-fest sets it on purpose, so that its `.d.ts` sources are checked.
- when the project ships its own declarations: more than 5 `.d.ts` files of its own, making up at least 20% of its own files. `skipLibCheck` would stop checking them too. A Next.js app's `next-env.d.ts` and a globals file do not count as that.

It is not reported for `tsc -b` projects (project references).

## Fix

```jsonc
// tsconfig.json
{ "compilerOptions": { "skipLibCheck": true } }
```

## Trade-off

You no longer see errors that come from conflicting declarations between two libraries. In practice those surface as errors in your own code anyway. Keep it off in a package whose job is to ship declarations.
