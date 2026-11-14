# barrel-imports

**Finding:** files are loaded only through barrel re-exports.

## What it is

A barrel is an `index.ts` made of `export * from "./x"` lines. Importing one name from it makes the compiler load, bind and check **every** module it re-exports.

## How typescript-perf detects it

The finding needs both of these sources:

- `--explainFiles` shows which files are in the program **only** because a barrel re-exports them. A barrel is a file whose statements are at least 80% re-exports.
- One `--generateTrace` run gives the check time of those files.

It is reported only when a barrel brings in at least 5 files, which together cost at least 20 ms **and** at least 3% of the program's check time. A big barrel that costs nothing is not a finding.

It is reported as **Suggested**: the gain depends on which imports you change, so typescript-perf cannot re-measure it for you.

## Fix

```ts
// before
import { formatDate } from "@/utils";
// after
import { formatDate } from "@/utils/date";
```

Or split the barrel so each entry point re-exports what is used together.
