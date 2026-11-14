# barrel-reexports

**Pattern (typescript-perf why):** a barrel file brings many files into the program.

This is the `typescript-perf why` side of the [barrel-imports](barrel-imports.md) finding. It covers each barrel whose files are in the program only because of its re-exports (`--explainFiles`): at least 5 files, which cost at least 20 ms of check time in the trace.

See [barrel-imports](barrel-imports.md) for the fix.
