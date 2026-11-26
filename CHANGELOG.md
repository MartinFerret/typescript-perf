# Changelog

All notable changes to typescript-perf. The JSON output follows its own schema version (`typescript-perf/v1`, see
[docs/schema.md](docs/schema.md)).

## Unreleased

### Fixed

- `why` exited with code 0 and an empty or partial report when the traced compile ran out of memory. The compiler
  writes `trace.json` while it checks and the types files at the end, so the unfinished trace could still be read:
  on a large project the report had no files at all with Node's default heap, and files but no type counts with a
  larger one. `why` (and the trace step of `compare --why`) now stops with an error and exit code 2 when the compiler
  ran out of memory (Node's heap limit, the Go runtime, or a kill signal), when a trace file is not terminated, or
  when a types file is missing.

## [0.2.1] - 2026-11-15

### Fixed

- `--tsc` and `--tsc7` given as `node_modules/.bin/tsc` reported the wrong version (for example "is 1.0.0"): the
  symlink was not resolved, and the version was read from whatever package.json sat above `node_modules`. The version
  now comes from the compiler itself (`tsc -v`), with the package.json of the real file as a fallback.
- `ts7` credited parallel checking with part of the speed-up even when it brought nothing (on a 2-CPU machine,
  single-threaded was faster than the default). The split is now computed from the measurements: the parallelism
  factor (single-threaded / default) is reported only when the run ranges do not overlap. Otherwise the summary says
  that all of the gain comes from the native compiler, with the number of CPUs, and whether parallel checking is
  neutral or slower. A `--checkers` value clearly faster than the default is reported with its time.
- `ts7` gave no warning when a condition's runs were widely spread (40.91% for the TypeScript 7 default on a busy
  machine). Above a 10% spread (documented in the README), a warning names the condition, gives its spread and range,
  and advises more runs than were made (`--runs 10`, or twice the runs already made) or closing other
  applications. It appears in the summary, in `ts7.warnings` in the JSON, and
  in the terminal, Markdown and HTML outputs.
- `ts7 --markdown` printed an empty comment. It now has a table per condition (check time median, min, max, spread,
  total time, memory), the warnings, the summary, the tsconfig options to change and the new errors.

## [0.2.0] - 2026-11-14

First release meant for CI. The project was called `typecost` up to 0.1. It is now `typescript-perf`, with the commands `typescript-perf` and `tsperf`, the schema `typescript-perf/v1` and the config file `typescript-perf.config.ts`.

### Commands

- `typescript-perf`: measures the type-check (median, min and max over N runs, after a warm-up run) and lists findings. Findings
  that can be applied without touching your files are re-measured. They are reported as **Verified** only when every
  run is faster than every baseline run and the compiler's diagnostics are byte-identical.
- `typescript-perf why`: one `--generateTrace` run, streamed. It shows top files, top expressions, types created per
  declaration (per checker on TypeScript 7), duplicate packages, and the costly patterns the trace proves. `--open`
  keeps the trace for Perfetto.
- `typescript-perf compare <ref>`: the working tree against a git ref, in a temporary worktree, with runs interleaved in
  alternating order. Each delta comes with its noise. `--fail-on metric:pct%` sets thresholds, and `--why` attributes
  instantiation changes to declarations.
- `typescript-perf budget` / `budget --init`: absolute limits in `typescript-perf.config.ts` (or the `"typescript-perf"` field of
  package.json). Tolerance is 0 by default on TypeScript 5/6 and 1% for counters on TypeScript 7.
- `typescript-perf ts7`: the project's TypeScript against TypeScript 7, covering time, memory, single-threaded vs parallel,
  `--checkers` values, new and removed errors, and the tsconfig options each compiler rejects (from their own
  diagnostics).

### Findings

`skip-lib-check`, `implicit-types`, `stray-files`, `barrel-imports`, `duplicate-packages`, `explicit-return-types`,
`checkers`. Patterns in `why`: `mapped-type-as-remap`, `recursive-conditional`, `template-literal-union`, `variance`,
`barrel-reexports`. Each one has a page in [docs/patterns](docs/patterns).

### Output and integration

- Terminal output where every problem has the same structure: Problem, Evidence, Impact (before/after bars),
  Solution (the change as a diff), Status, Learn more. It adapts to the terminal width, works without colors, has
  clickable links, and shows a progress indicator with the current step and the elapsed time.
- `--html` / `--html-out`: a self-contained HTML report (no network, light and dark, printable, readable on a
  phone) that opens with a visual verdict: a check-time gauge, a treemap of files, a pass/fail banner or a column
  chart, depending on the command. The JSON is embedded and downloadable.
- Every check reports its outcome (`checks` in the JSON): what is already fine is shown, not only problems.

- `--json` (schema `typescript-perf/v1`, JSON Schema in `schema/`), `--markdown` (PR comment), `--json-file`.
- Composite GitHub Action (`action.yml`): compare with the base branch, budget, one sticky PR comment, report artifact.
- Public API: `analyze`, `measure`, `compare`, `checkBudget`, `why`, `ts7Report`, `defineConfig`, and the types.

### Compatibility

- TypeScript 5.x, 6.0 and 7.0, through the compiler's CLI only. typescript-perf never loads the compiler API.
- Optional flags (`--checkers`, `--singleThreaded`...) are detected from `tsc --help --all`, never assumed.
- Project references are measured with `tsc -b --force` in a temporary copy, per project.
- Incremental projects (Next.js) are measured with `--incremental false`, so a warm build cache cannot fake a speed-up.
- Node 20 and 22, Linux and macOS.

## [0.1.0]

Prototype: measurement and three findings.
