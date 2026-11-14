# variance

**Pattern (typescript-perf why):** computing the variance of a generic type is expensive.

## What it is

To check `Foo<A>` against `Foo<B>`, the checker first works out how `Foo` uses its type parameters (covariant, contravariant, invariant). It does that by relating marker instantiations of the whole type. For a large type this is costly, but it happens once per type.

## How typescript-perf detects it

From the trace: the duration of `getVariancesWorker` events, attributed to their declaration through the types dump. It is reported when the total is at least 25 ms.

## Fix

Variance annotations tell the checker the answer:

```ts
interface Store<in out S> { ... }
```

**Warning.** The compiler only partly validates these annotations. Method parameters are checked bivariantly, so a wrong annotation can **hide real errors**. Use them only when you are sure, and typescript-perf never adds them for you.
