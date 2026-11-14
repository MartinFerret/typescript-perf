# mapped-type-as-remap

**Pattern (typescript-perf why):** a mapped type with `as` key remapping, indexed at many call sites.

## What it is

```ts
type SettingsEvents = {
  [K in Paths<Settings> as `${K}:changed`]: (value: Get<Settings, K>) => void;
};
declare function on<E extends keyof SettingsEvents>(event: E, cb: SettingsEvents[E]): void;
```

To resolve `SettingsEvents[E]` through the `as` clause, the checker has to evaluate the mapped type "backwards" at each call site. With hundreds of listeners this creates tens of thousands of types.

## How typescript-perf detects it

The detection is evidence-based:

- **Trace:** the types dump has at least 20 indexed-access types whose object type is the same declaration.
- **Source:** that declaration's text contains `[K in ... as`.

## Fix

Infer the key from a generic parameter instead of indexing the remapped type:

```ts
declare function on<P extends Paths<Settings>>(event: `${P}:changed`, cb: (value: Get<Settings, P>) => void): void;
```

Lab: [001: typed events](https://martinferret.github.io/typescript-performance-lab/experiments/001-typed-events/) measured this change.
