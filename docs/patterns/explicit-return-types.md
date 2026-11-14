# explicit-return-types

**Finding:** declaration emit writes out huge inferred types.

## What it is

When an exported function or constant has no type annotation, the compiler must print its full inferred type into the `.d.ts` file. That type can be thousands of characters (deeply nested generics, expanded unions). The printing takes time, and every consumer re-checks the result.

## How typescript-perf detects it

Only for projects with `declaration` or `composite` enabled. typescript-perf runs one declaration-only emit (`--emitDeclarationOnly`) into a temporary folder. It reads `Emit time` from the compiler's `--extendedDiagnostics` and inspects the emitted files. It is reported only when all three hold:

- emit takes at least 50 ms,
- emit takes at least 20% of check time,
- at least one emitted declaration line is 2,000 characters or longer.

It is reported as **Suggested**: the right annotation is a decision about your public API.

## Fix

```ts
// before
export const createStore = (init: State) => ({ ... });
// after
export interface Store { ... }
export const createStore = (init: State): Store => ({ ... });
```

TypeScript's `isolatedDeclarations` option enforces this everywhere.
