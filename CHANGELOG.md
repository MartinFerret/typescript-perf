# Changelog

All notable changes to typescript-perf. The JSON output follows its own schema version (`typescript-perf/v1`, see
[docs/schema.md](docs/schema.md)).

## [0.3.0] - 2026-12-02

A CI mode that catches type-checking cost regressions on each pull request.

### Added

- `typescript-perf snapshot --out <file>`: measures the project and writes types, instantiations, symbols, memory
  used, check time, the TypeScript version and the commit to a JSON file (schema `typescript-perf/v1`, command
  `snapshot`). `--ref <ref>` measures a git ref in a temporary worktree. `--why` also records the types created per
  declaration (the 500 largest).
- `typescript-perf compare <base.json> <head.json>`: compares two snapshots without running a compiler, in the
  terminal, Markdown (`--markdown`, for a pull-request comment), JSON and HTML. Types, instantiations and symbols are
  judged on any pair of snapshots. Times and memory are judged only when both snapshots come from the same machine and
  CI run. Otherwise they are shown as "not judged". Snapshots taken with different TypeScript versions are reported
  with a warning and no limit is applied.
- `--fail-on` accepts absolute limits, `metric:+2000`, next to relative ones, `metric:5%`. Two rules on the same
  metric are one limit with a floor: the metric fails only above both. The report shows the change in percent and in
  absolute for every metric and, for each rule, which limit was or was not reached. A failure says what was exceeded,
  by how much, and how to change the limit. `symbols` is a new metric. `failOn` can be set in
  `typescript-perf.config.ts`.
- `Symbols` is measured and reported everywhere a measurement is (`total.symbols` in the JSON).
- Public API: `snapshot`, `compareSnapshots`, `parseThresholds`, `evaluateThresholds`, `DEFAULT_CI_FAIL_ON`.

### Changed

- GitHub Action: it now compares snapshots. The base snapshot comes from the Actions cache, or is measured in a git
  worktree when the cache has none that fits (another commit, another TypeScript version, an unreadable file). The
  cache never fails the job. On events other than pull requests (a push to `main`), the action records a snapshot
  for later pull requests. New inputs: `cache`, `tsc`. New output: `base-source`.
- GitHub Action: `fail-on` now defaults to `types:1%,types:+1000,instantiations:1%,instantiations:+2000` (it was empty,
  so nothing failed unless you set it). Set `fail-on: none` for the previous behaviour. The values come from
  measurements on a small project and on type-fest, in the README: 1% separates type-fest's own history (at most
  +0.64% between two commits) from a deliberately costly file (+1.18%), and the floors let ordinary work through on a
  small project. On a large repository, absolute limits have to be set for the project. Check time is shown and does
  not fail the job unless you add a rule for it.
- GitHub Action: a comment that cannot be posted (a pull request from a fork has a read-only token) is a warning, no
  longer a failed job. The report is always in the job summary.
- GitHub Action: the uploaded artifact also holds `comment.md` and `pr-number.txt`, so that a separate `workflow_run`
  workflow can post the comment for pull requests from forks (documented in the README). The action does not use
  `pull_request_target`, and the README advises against it.
- The Markdown and terminal comparison tables have an "Absolute" column, and a table of the limits.

### Fixed

- `--json` and `--markdown` written to a pipe could be cut at 8,192 bytes: the command exited before its output was
  flushed. Seen on macOS runners with Node 20, where 8 integration tests read a truncated JSON report. The command now
  exits once stdout is flushed.

### Known limits

- TypeScript 7 is not deterministic on types and instantiations: the same type-fest commit measured twice differed
  by up to 33 types and 307 instantiations. The default floors (1,000 and 2,000) cover this variation.
- The action has been tested by running its scripts locally. The real `actions/cache` has not run in CI yet. A cache
  that cannot be used never fails the job: the base is measured in a worktree.

### Compatibility

- `compare <ref>` is unchanged: a temporary worktree, interleaved runs, the same options and exit codes. It remains
  the way to compare times, on one machine. Its JSON gains optional fields (`source`, `thresholds`).
- `instantiations:5` (without `%`) is still read as 5%. `parseFailOn` still returns the percentage rules.
- The JSON schema stays `typescript-perf/v1`: every new field is optional, and `snapshot` is a new `command` value.
- With the action, the base is no longer measured with interleaved runs, so its times are not compared when the base
  comes from the cache. Use `compare <ref>` for times.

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
