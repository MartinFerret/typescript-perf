# recursive-conditional

**Pattern (typescript-perf why):** a recursive conditional type instantiated many times.

## What it is

```ts
type Paths<T> = T extends object ? { [K in keyof T]: K | `${K}.${Paths<T[K]>}` }[keyof T] : never;
```

Each level of recursion is a new instantiation, and the checker re-evaluates the whole chain for every distinct input type.

## How typescript-perf detects it

All three conditions must hold:

- **Trace:** the declaration is among the top 30 by number of types created from it, with at least 200, and it is not part of TypeScript's own lib files.
- **Source:** its text refers to itself and contains a conditional type (`extends ... ?`).
- **Depth limits:** if the trace contains depth-limit events, their count is added to the evidence.

## Fix

- Bound the recursion: a depth counter (`D extends unknown[]`, stop at a fixed length) or a tail-recursive form with an accumulator.
- Name intermediate results with type aliases, so the checker can reuse them.
- Accept a less precise type at the edges (e.g. `string` past depth 5).
