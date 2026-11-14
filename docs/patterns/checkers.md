# checkers

**Finding:** another `--checkers` value is faster on this machine (TypeScript 7).

## What it is

TypeScript 7 type-checks in parallel with a fixed number of checkers. On a machine with many cores, a different number can finish sooner, at the cost of more memory.

## How typescript-perf detects it

Only if the installed compiler lists `--checkers` in `tsc --help --all` (typescript-perf never assumes a flag exists), and only if your tsconfig does not already set it. typescript-perf measures the project with `--checkers 2`, `8` and `16`, skipping any value above the number of logical CPUs. The best value is reported only if it is at least 10% faster, **Verified** (every run faster than every default run) and with byte-identical diagnostics.

The result is about **this machine**. Your CI runners usually have fewer cores, so measure there before you rely on it.

## Fix

```sh
tsc --checkers 8
```

or `"checkers": 8` in tsconfig.json.

Lab: [002: TypeScript 6 vs 7 on type-fest](https://martinferret.github.io/typescript-performance-lab/experiments/002-ts6-vs-ts7-type-fest/)
