<div align="center">

# typescript-perf

**Find out why TypeScript is slow on your project, with fixes proven on your own code.**

[![npm](https://img.shields.io/npm/v/typescript-perf?color=3178c6)](https://www.npmjs.com/package/typescript-perf)
[![CI](https://github.com/MartinFerret/typescript-perf/actions/workflows/ci.yml/badge.svg)](https://github.com/MartinFerret/typescript-perf/actions/workflows/ci.yml)
[![TypeScript 5 · 6 · 7](https://img.shields.io/badge/TypeScript-5%20%C2%B7%206%20%C2%B7%207-3178c6)](#compatibility)
[![Node ≥ 20](https://img.shields.io/badge/node-%E2%89%A5%2020-339933)](#compatibility)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Quick start](#quick-start) · [What you get](#what-you-get) · [Commands](#commands) · [Benchmarks](#benchmarks) · [How it works](#how-it-works) · [CI](#in-ci) · [FAQ](#faq)

</div>

<p align="center"><img src="docs/assets/terminal-analyze.png" alt="typescript-perf output: measurement with median and range over 3 runs, then a finding with problem, evidence, before/after impact bars, the tsconfig change, and its verified status" width="820"></p>

```sh
npx typescript-perf
```

No config, no plugin, nothing written to your project. typescript-perf runs the TypeScript your project already uses
(5.x, 6.0 or 7.0) through its command line, measures it several times, finds the causes in the compiler's own
diagnostics and traces, and **tries each fix it can apply without touching your files**.

A fix is marked **Verified** only if it was applied, re-measured, came out faster than the run-to-run noise, **and**
left the compiler's diagnostics byte-identical. Everything else is labelled for what it is.

## Why typescript-perf

|  |  |
|---|---|
| **Evidence, not hints** | Every finding lists the measured facts it comes from. Nothing is reported because a type merely looks big. |
| **Fixes proven on your code** | Fixes are applied in a temporary configuration, measured again, and the diagnostics compared byte for byte. |
| **Honest numbers** | Medians over several runs, with min, max and noise. A difference counts only when it is outside the noise. |
| **TypeScript 5, 6 and 7** | Formats tested against real outputs of 5.9, 6.0 and 7.0. TypeScript 7 flags such as `--checkers` are detected, never assumed. |
| **Built for CI** | Catch type-checking regressions on every pull request: snapshots, limits in % and in absolute, one pull-request comment, stable JSON (`typescript-perf/v1`). |
| **Safe** | Read-only on your project. Uses the compiler CLI only, never its API, so it measures exactly what your `tsc` does. |

## Contents

- [Quick start](#quick-start)
- [What you get](#what-you-get): terminal, HTML report, JSON, Markdown
- [Commands](#commands): `typescript-perf`, `why`, `compare`, `snapshot`, `budget`, `ts7`
- [Findings and patterns](#findings-and-patterns)
- [Benchmarks](#benchmarks)
- [How it works](#how-it-works) and [what the results guarantee](#what-the-results-guarantee)
- [In CI](#in-ci): GitHub Action, thresholds, other CI, budgets, known limits
- [Reading the numbers](#reading-the-numbers)
- [Configuration](#configuration) · [JSON and API](#json-and-api) · [Compatibility](#compatibility)
- [Troubleshooting](#troubleshooting) · [FAQ](#faq)

## Quick start

```sh
# 1. Measure, and get the verified fixes
npx typescript-perf

# 2. See where the check time goes: files, expressions, types, proven patterns
npx typescript-perf why

# 3. Open the full report in your browser
npx typescript-perf --html
```

Installed in the project, the shorter `tsperf` works too:

```sh
npm i -D typescript-perf     # or: pnpm add -D typescript-perf / yarn add -D typescript-perf
npx tsperf why
```

Requires Node 20 or later and a project with TypeScript installed.

## What you get

### In the terminal

Each problem is presented the same way: **Problem** (what is going on), **Evidence** (the measured facts),
**Impact** (before/after, when the fix was re-measured), **Solution** (the change, as a diff), **Status** (Verified,
Suggested or Rejected, and why), **Learn more** (a page on how it is detected and fixed). Output adapts to the terminal
width, works without colors (`NO_COLOR`, CI logs), and links are clickable in terminals that support it.

<p align="center"><img src="docs/assets/terminal-why.png" alt="typescript-perf why: check time per file with bars, slowest expressions, types created per declaration, and a proven costly pattern with its fix" width="820"></p>

### A report you can share

`--html` writes a single, self-contained HTML file and opens it. Every page starts with a visual verdict:

| Command | First thing you see |
|---|---|
| `typescript-perf` | A gauge of the check time with its fast / moderate / slow zones, where the verified fix would bring it, and three counters: to fix, best verified gain, already fine |
| `why` | Your code vs libraries, and a treemap where each file's area is its check time (hot files in red) |
| `compare` | A full-width **Failed**, **Slower** or **No regression** banner, then each metric with its change |
| `ts7` | The speed-up in large type, readiness, and a column chart of every variant |
| `budget` | Pass or fail, and how much of each budget is used |

Then each fix with its measured gain, the exact change as a diff, and its proof. What is already fine comes after, and
the raw numbers last. No network access, light and dark themes, readable on a phone, printable. The JSON report is
embedded and can be downloaded from the page.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/report-dark.png"><img src="docs/assets/report-light.png" alt="HTML report: project and machine, key figures with the value of each run, summary of verified fixes, and finding cards with before/after bars and the configuration diff" width="820"></picture></p>

### For machines

- `--json`: one object with a stable, documented schema ([`typescript-perf/v1`](docs/schema.md),
  [JSON Schema](schema/typescript-perf-v1.schema.json)).
- `--markdown`: a pull-request comment (tables, collapsible details).
- `--json-file <path>` and `--html-out <path>`: several outputs from **one** run.

## Commands

### `typescript-perf`: measure and fix

Measures the type-check (3 runs after a discarded warm-up run by default), then looks for known problems. Each
finding that can be applied with a flag or a temporary tsconfig is re-measured before it is reported.

```sh
typescript-perf                     # tsconfig.json in the current directory
typescript-perf -p packages/web     # another project
typescript-perf --runs 5            # tighter numbers
typescript-perf --no-findings       # measure only
```

### `typescript-perf why`: where the check time goes

One compile with `--generateTrace`, streamed (traces of several GB are fine). It reports check time per file,
the slowest expressions, the types created per declaration (per checker on TypeScript 7), duplicate packages, and
the costly patterns the trace **proves**.

```sh
typescript-perf why
typescript-perf why --open          # keep the trace and explore it in Perfetto
```

### `typescript-perf compare <ref>`: did this branch make it slower?

Checks out `<ref>` in a temporary git worktree and measures both sides with interleaved runs, alternating the order,
so a slower machine affects both sides alike. Every delta comes with its noise.

```sh
typescript-perf compare origin/main
typescript-perf compare origin/main --fail-on instantiations:5%,checkTimeMs:15%
typescript-perf compare origin/main --why     # which declarations created the extra types
```

This is the mode to use on your machine, and the only one that compares **times** fairly.

### `typescript-perf snapshot` and `compare <base.json> <head.json>`: the same check, in two steps

`snapshot` measures the project and writes the numbers to a file: types, instantiations, symbols, memory used, check
time, the TypeScript version and the commit. `compare` then reads two snapshots and runs no compiler, so the base can
be measured once, on another job, and kept in a cache. This is what the [GitHub Action](#github-action) does.

```sh
typescript-perf snapshot --out head.json                      # the working tree
typescript-perf snapshot --ref origin/main --out base.json    # a git ref, in a temporary worktree
typescript-perf compare base.json head.json --fail-on instantiations:5%,instantiations:+2000
typescript-perf snapshot --why --out head.json                # also record the types created per declaration
```

Types, instantiations and symbols do not depend on the machine, so two snapshots taken on different runners compare
exactly. Times and memory are compared only when both snapshots come from the same machine and CI run. Otherwise
they are shown and not judged. Two snapshots taken with different TypeScript versions are not compared at all: the
same code gives different counters with each compiler (see [Compatibility](#compatibility)).

### `typescript-perf budget`: limits for CI

```sh
typescript-perf budget --init       # writes typescript-perf.config.ts from the current numbers, with a margin
typescript-perf budget              # exit code 1 when over budget
```

### `typescript-perf ts7`: should we move to TypeScript 7?

Your current TypeScript against TypeScript 7 on this project: check time, single-threaded vs parallel, `--checkers`
values, memory, new or removed errors, and the tsconfig options each compiler rejects (from their own diagnostics).

```sh
typescript-perf ts7                          # finds @typescript/native-preview or a "typescript@7" alias
typescript-perf ts7 --tsc7 path/to/tsc       # or point to it
```

### Options

| Option | |
|---|---|
| `-p, --project <path>` | tsconfig to measure (default `tsconfig.json`) |
| `-r, --runs <n>` | measured runs per side (default 3) |
| `--no-warmup` | keep the first run instead of discarding it |
| `--tsc <path>` | compiler to use (default: the project's own TypeScript) |
| `--tsc7 <path>` | TypeScript 7 compiler for `ts7` |
| `--no-findings` | measure only |
| `--no-trace` | skip the trace: faster, but no barrel finding |
| `--why` | `compare <ref>`, `snapshot`: attribute the change to declarations |
| `--fail-on <rules>` | `compare`: exit 1 above these growths, e.g. `instantiations:5%,instantiations:+2000` ([thresholds](#thresholds)) |
| `--out <file>` | `snapshot`: where to write the snapshot |
| `--ref <ref>` | `snapshot`: measure a git ref instead of the working tree |
| `--open` | `why`: keep the trace for Perfetto |
| `--html` · `--html-out <path>` · `--no-open` | HTML report |
| `--json` · `--json-file <path>` | JSON report |
| `--markdown` | Markdown (pull-request comment) |

Exit codes: `0` success · `1` a budget or `--fail-on` rule failed · `2` usage or compiler error.

## Findings and patterns

| Finding | Detected from | Verified by re-measuring |
|---|---|---|
| [`skip-lib-check`](docs/patterns/skip-lib-check.md) | a run with `--skipLibCheck` | ✔ |
| [`stray-files`](docs/patterns/stray-files.md) | `--explainFiles`: build output matched by `include` | ✔ with a temporary tsconfig |
| [`checkers`](docs/patterns/checkers.md) | TypeScript 7 runs with `--checkers 2 / 8 / 16` | ✔ |
| [`barrel-imports`](docs/patterns/barrel-imports.md) | `--explainFiles` and the check time in the trace | the fix is in your imports |
| [`duplicate-packages`](docs/patterns/duplicate-packages.md) | `packageId` in `--explainFiles`, `@typescript/analyze-trace` | the fix is in your lockfile |
| [`implicit-types`](docs/patterns/implicit-types.md) | `--explainFiles`, TypeScript 5 and earlier | ✔ with `--types` set to the packages the program uses |
| [`explicit-return-types`](docs/patterns/explicit-return-types.md) | a declaration-only emit run | you choose the annotations |

`why` reports a pattern only when the trace shows its cost:

| Pattern | Proven by |
|---|---|
| [`mapped-type-as-remap`](docs/patterns/mapped-type-as-remap.md) | an `as` clause in the source, types created from it, and the check time of the files that use it |
| [`recursive-conditional`](docs/patterns/recursive-conditional.md) | a self-referencing conditional type with ≥ 5% of all types, or depth-limit events on its types |
| [`template-literal-union`](docs/patterns/template-literal-union.md) | a union of ≥ 500 members, and ≥ 20 ms of relation checks on it |
| [`variance`](docs/patterns/variance.md) | the variance computation's own time (nested computations are not counted twice) |
| [`barrel-reexports`](docs/patterns/barrel-reexports.md) | files only a barrel brings in, and their check time |

## Benchmarks

Real runs, not illustrations. Apple M3 Pro (12 CPUs, 36 GB), Node 22, 3 measured runs after a warm-up run, median.

### Moving to TypeScript 7 (`typescript-perf ts7`)

| Project | Files | TypeScript 5/6 | TypeScript 7.0.2 | Single-threaded | Best `--checkers` | New errors |
|---|---:|---:|---:|---:|---:|---|
| [Lab 001](https://martinferret.github.io/typescript-performance-lab/experiments/001-typed-events/), typed events | 65 | 940 ms (6.0.3) | **340 ms** (2.8×) | 469 ms | 341 ms (8) | none |
| Next.js 16 production app | 1,460 | 3.34 s (5.9.3) | **223 ms** (15×) | 496 ms | 208 ms (8) | none |
| [type-fest](https://github.com/sindresorhus/type-fest), full test suite | 653 | 79.2 s (6.0.3) | **14.7 s** (5.4×) | 26.1 s | 9.7 s (8) | none |

On type-fest, TypeScript 6 needs a 16 GB heap (`NODE_OPTIONS=--max-old-space-size=16384`). Compiler-reported memory
went from 10.5 GB to 10.1 GB, and TypeScript 7's counters varied by less than 0.01% between runs.

Ratios depend on the machine's state. On the same laptop, another session measured the Next.js app at 4.97 s → 583 ms
(8.5×) instead of 15×. Within a session the runs agree, but between sessions they can differ. Measure on your own CI
runner before you plan around a number.

### What it finds

| Project | Result |
|---|---|
| Lab 001 `before/` | `why` proves the `as` remap: 1,738 types created from `SettingsEvents`, 42% of the check time in the files that use it. `skip-lib-check` verified in every session, between −19% and −30% depending on the session, with identical diagnostics. |
| Lab 001 `after/` (fix applied) | No pattern reported. |
| Next.js 16 app | Already well configured. One suggestion: 4 `@types` packages loaded but never used. |
| type-fest | No finding, by design: it disables `skipLibCheck` on purpose and ships its own `.d.ts`. `why` points to `VariableLengthArraySliceHelper` (6.1 s computing its variance) and the slowest type tests. |

### How long it takes

The time of a few type-checks, plus one traced compile for findings and `why`:

| Project | `typescript-perf` | `why` | `ts7` |
|---|---:|---:|---:|
| Lab 001 (1 s check) | 23 s | 13 s | 13 s |
| Next.js app (3 s check) | 52 s | 16 s | 27 s |
| type-fest (80 s check) | 22 min | 15 min | 11 min |

## How it works

```mermaid
flowchart LR
  A[tsconfig] --> B["tsc --extendedDiagnostics<br/>× (1 warm-up + N runs)"]
  B --> C[median · min · max · noise]
  A --> D["tsc --explainFiles<br/>why each file is in"]
  A --> E["tsc --generateTrace<br/>streamed"]
  D --> F[candidate findings]
  E --> F
  F --> G{"apply the fix<br/>(flag or temporary tsconfig)"}
  G --> H["measure again<br/>compare diagnostics"]
  H --> I["Verified / Rejected"]
  F --> J["Suggested<br/>(needs your decision)"]
```

1. **Find the compiler** your project uses (`@typescript/native-preview`, `typescript`, or an npm alias), and the
   flags it supports, from its own `--help --all`.
2. **Measure.** One discarded warm-up run, then N runs of `--extendedDiagnostics`. Incremental projects run with
   `--incremental false`, so a build cache cannot fake a speed-up. Project references are built with `tsc -b --force`
   in a temporary copy.
3. **Explain.** `--explainFiles` says why every file is in the program. One `--generateTrace` run, streamed, gives
   time per file and expression, the types created and their declarations.
4. **Verify.** Fixes that need no decision from you are applied (a command-line flag or a temporary tsconfig that
   `extends` yours, in the system temp folder) and measured again.
5. **Report**, in the terminal, HTML, JSON or Markdown.

## What the results guarantee

- **Verified** means: the fix was applied, every run with the fix was faster than every run without it, and the
  compiler's diagnostics were byte-identical. The JSON Schema rejects a verified finding without identical
  diagnostics.
- **Suggested** means the evidence is measured, but the fix needs a decision only you can make (how to split a barrel,
  which public type to declare, how to deduplicate a package).
- **Already fine** lists the checks that ran and passed, with what was measured. When a fix gives no gain outside the
  noise, it is reported there, not as a problem.
- **Rejected** means the fix was tried and would change your diagnostics: typescript-perf tells you how many errors
  would appear or disappear.
- A **pattern** in `why` is reported only with trace evidence of its cost. There is no "this type looks complex"
  heuristic.
- **Your files are never modified.** The only file typescript-perf ever writes in your project is
  `typescript-perf.config.ts`, and only on `budget --init`.

## In CI

### GitHub Action

```yaml
# .github/workflows/typescript-perf.yml
name: typescript-perf
on:
  pull_request:
  push:
    branches: [main]   # records the snapshot that later pull requests compare with
permissions:
  contents: read
  pull-requests: write
jobs:
  typescript-perf:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - uses: MartinFerret/typescript-perf@v0.3.0
```

On a pull request, the action:

1. takes a snapshot of the pull request (GitHub's merge commit);
2. gets the snapshot of the base commit from the Actions cache. If the cache has none, or one that does not fit
   (another commit, another TypeScript version, an unreadable file), it measures the base commit in a git worktree.
   **The cache is only a shortcut: it never fails the job**;
3. compares the two, keeps **one** comment up to date on the pull request, writes the same report to the job
   summary, and uploads the JSON files as an artifact;
4. fails the job when a [threshold](#thresholds) is crossed, or when `typescript-perf.config.ts` has a budget and it
   is exceeded.

On any other event (the `push` to `main` above), it only records a snapshot of that commit in the cache. The `push`
trigger is optional: without it, each pull request measures its base once and reuses it on later pushes.

<details><summary>What the comment looks like when a pull request adds a costly type</summary>

> **❌ Type-checking cost regression**
>
> Snapshots `base.json` (7ec89f6) → `head.json` (6fe6d2d), TypeScript 6.0.3, 3 runs per side.
>
> | Metric | Base | This PR | Change | Absolute | |
> |---|---:|---:|---:|---:|---|
> | Check time | 80 ms | 90 ms | +12.5% | +10 ms | 🔺 higher |
> | Total time | 140 ms | 150 ms | +7.14% | +10 ms | within noise |
> | Memory (compiler) | 33 MB | 40 MB | +18.62% | +6 MB | 🔺 higher |
> | Types | 3,359 | 3,816 | +13.61% | +457 | 🔺 higher |
> | Instantiations | 1,181 | 4,940 | +318.29% | +3,759 | 🔺 higher |
> | Symbols | 8,140 | 8,392 | +3.1% | +252 | 🔺 higher |
> | Files | 60 | 61 | +1.67% | +1 | 🔺 higher |
>
> | Limit (`fail-on`) | Change | Allowed | Result |
> |---|---:|---:|---|
> | Types | +13.61% (+457) | 1% and +1,000 | ✅ +13.61% is above 1%, but +457 is below the floor of +1,000 |
> | Instantiations | +318.29% (+3,759) | 1% and +2,000 | ❌ above both limits, 1% and +2,000 |
>
> **Failed:** instantiations grew by 318.29% (+3,759), above both limits, 1% and +2,000. If this growth is expected,
> raise the limit: --fail-on instantiations:1%,instantiations:+2000 with higher values (the fail-on input of the
> GitHub Action).

With `why: true`, the comment also lists the declarations that created the extra types (here `Paths`, at
`src/paths.ts:3`, first).

This is the real output for the pull request in `tests/fixtures/ci-mini.pr-recursive`, on an Apple M3 Pro with
Node 22.23.3. Counters are the same on any machine; the times are not.

</details>

| Input | Default | |
|---|---|---|
| `project` | `tsconfig.json` | tsconfig, relative to `working-directory` |
| `working-directory` | `.` | where `node_modules` and the tsconfig are |
| `runs` | `3` | measured runs per snapshot, after a warm-up run |
| `base` | the PR's base commit | ref to compare with |
| `fail-on` | `types:1%,types:+1000,instantiations:1%,instantiations:+2000` | see [thresholds](#thresholds). `none`: report only |
| `fail-on-budget` | `true` | fail the job when the budget is exceeded |
| `comment` | `true` | post or update the pull-request comment |
| `why` | `false` | show which declarations created the extra types (one more compile per snapshot) |
| `tsc` | the project's TypeScript | compiler to measure with, e.g. a TypeScript 7 installed under another name |
| `cache` | `true` | keep snapshots in the Actions cache |

Outputs: `report` (path of the JSON report), `failed` (`"true"` or `"false"`), `base-source` (`cache`, `worktree`,
or `none` outside pull requests).

### Pull requests from forks

A `pull_request` workflow triggered from a fork runs with a read-only token and no secrets, so it cannot comment.
Do not switch it to `pull_request_target` to get a write token: that would run the fork's code (its `npm ci`, its
tsconfig, its dependencies) with your repository's permissions. Split the work in two instead.

The workflow above stays as it is, with `comment: false`. It runs the fork's code without any permission, and the
action uploads the report as the `typescript-perf-report` artifact (`comment.md`, the JSON files, and
`pr-number.txt`):

```yaml
      - uses: MartinFerret/typescript-perf@v0.3.0
        with:
          comment: false
```

A second workflow runs after it, from your default branch, with write access. It never checks out or runs the pull
request's code: it only reads the artifact and posts it.

```yaml
# .github/workflows/typescript-perf-comment.yml
name: typescript-perf comment
on:
  workflow_run:
    workflows: [typescript-perf]
    types: [completed]
permissions:
  actions: read
  pull-requests: write
jobs:
  comment:
    if: github.event.workflow_run.event == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: typescript-perf-report
          run-id: ${{ github.event.workflow_run.id }}
          github-token: ${{ github.token }}
          path: report
      - name: Post or update the comment
        env:
          GH_TOKEN: ${{ github.token }}
          REPO: ${{ github.repository }}
          HEAD_SHA: ${{ github.event.workflow_run.head_sha }}
        run: |
          # The artifact was produced by the fork's run: treat it as data. The number must be a number,
          # and must be the pull request this run was for.
          pr=$(cat report/pr-number.txt)
          case "$pr" in '' | *[!0-9]*) echo "::error::not a pull request number"; exit 1 ;; esac
          [ "$(gh api "repos/$REPO/pulls/$pr" --jq .head.sha)" = "$HEAD_SHA" ] || { echo "::error::pull request $pr is not at $HEAD_SHA"; exit 1; }
          id=$(gh api "repos/$REPO/issues/$pr/comments" --paginate --jq '.[] | select(.body | startswith("<!-- typescript-perf -->")) | .id' | head -n1)
          if [ -n "$id" ]; then
            gh api -X PATCH "repos/$REPO/issues/comments/$id" -F body=@report/comment.md > /dev/null
          else
            gh api -X POST "repos/$REPO/issues/$pr/comments" -F body=@report/comment.md > /dev/null
          fi
```

The text of the comment comes from the fork's run, so a fork can make it say anything: that is all it can do. The
job's pass or fail status is still decided in the first workflow. This second workflow is given as a pattern: it is
not part of the action and is not covered by its tests.

### Thresholds

A rule is `metric:N%` (growth relative to the base) or `metric:+N` (growth in the metric's own unit). **Two rules on
the same metric are one limit with a floor: the metric fails only when its growth is above both.** `metric:5`, without
`%`, is read as 5%, as it always was.

```sh
--fail-on instantiations:5%                         # fails above +5%
--fail-on instantiations:+50000                     # fails above +50,000 instantiations
--fail-on instantiations:5%,instantiations:+2000    # fails above +5% and above +2,000
--fail-on types:5%,checkTimeMs:20%                  # any metric: types, instantiations, symbols, files, checkTimeMs, totalTimeMs, memoryMB
```

The report shows both values for every metric, and for each rule which limit was or was not reached, for example
`+13.61% is above 1%, but +457 is below the floor of +1,000`. A failure says what was exceeded, by how much, and what to
change. The command line has no default: `compare` fails only on the rules you give (or on `failOn` in
`typescript-perf.config.ts`). The GitHub Action applies
`types:1%,types:+1000,instantiations:1%,instantiations:+2000` unless `fail-on` says otherwise.

**Check time never fails by default.** It is shown, but it depends on the runner: add `checkTimeMs:20%` only if your
runners are steady. When the base snapshot comes from the cache it was measured on another machine, and a rule on
time or memory is then skipped and reported as skipped.

**Why 1%, and why floors of 1,000 types and 2,000 instantiations.** A percentage alone fails small projects on
ordinary work, and a floor alone means nothing on a large one. The defaults were set on two projects:
`tests/fixtures/ci-mini` (3,357 types and 1,181 instantiations with TypeScript 5.9.3) and type-fest (its full test
suite at commit `50dae0b`: 9,573,993 types and 36,347,820 instantiations with TypeScript 7.0.2).

| Change | Types | Instantiations | With the default limits |
|---|---:|---:|---|
| ci-mini: rename, comment, one plain function | 0 | 0 | passes |
| ci-mini: an ordinary feature (an interface, `Partial`, `Pick`, five functions) | +359 (+10.69%) | +801 (+67.82%) | passes: above 1%, below both floors |
| ci-mini: a recursive type building every settings path, used at 40 call sites | +457 (+13.61%) | +3,759 (+318.29%) | **fails** on instantiations |
| the same recursive type with TypeScript 7.0.2 | +949 (+14.92%) | +5,881 (+293.9%) | **fails** on instantiations |
| type-fest: the same commit measured twice, largest gap over 12 commits | 33 | 307 | passes: run-to-run variation |
| type-fest: 11 consecutive pairs of commits, the largest (`916ed24` → `80b7baa`) | +45,907.5 (+0.49%) | +230,544.5 (+0.64%) | all 11 pass |
| type-fest: a 1,601-line test file with 40 deep `Paths` / `Get` types added on `50dae0b` | +31,484 (+0.33%) | +428,684 (+1.18%) | **fails** on instantiations |

The half values are medians of two runs that differed.

- **1%** separates what type-fest's own history does (at most +0.64% between two commits) from a deliberately costly
  file (+1.18%).
- **The floors** let ordinary work through on a small project (359 types, 801 instantiations) and stop the costly
  type through its instantiations (3,759). They also cover the compiler's own variation, below.
- **TypeScript 7 is not deterministic on these counters.** Type-checking runs in parallel, and the same commit
  measured twice gave up to 33 types and 307 instantiations of difference on type-fest. TypeScript 5 and 6 give
  identical counters on every run. The floors are 30 times and 6.5 times that variation, so it cannot fail a job by
  itself.

**On a large repository, set the absolute limits for your project.** The defaults are a starting point. On type-fest,
1% is 363,478 instantiations: a pull request can add a lot before it fails. An absolute limit alone catches less, but
it has to fit the project: `instantiations:+100000` fails the costly file above, and it would also have failed 3 of
the 11 real pairs of commits (+230,544.5, +127,287 and +109,910.5). Measure a few of your own merged pull requests
with `snapshot --ref`, then choose a limit above what they add. If your project is small and you want every +1% to
fail, drop the floors: `fail-on: types:1%,instantiations:1%`.

### Any other CI

```sh
# On the base branch (or from a cache keyed by its commit):
npx typescript-perf snapshot --out base.json
# On the pull request:
npx typescript-perf snapshot --out head.json
npx typescript-perf compare base.json head.json --fail-on types:1%,types:+1000,instantiations:1%,instantiations:+2000 \
  --markdown --json-file typescript-perf.json > comment.md
```

Or, in one job with the full git history, with interleaved runs:

```sh
npx typescript-perf compare origin/main --fail-on instantiations:5% --markdown --json-file typescript-perf.json
npx typescript-perf budget
```

### Budgets

```ts
// typescript-perf.config.ts (written by `typescript-perf budget --init`)
import { defineConfig } from "typescript-perf";

export default defineConfig({
  budget: {
    instantiations: 1_250_000,
    types: 410_000,
    checkTimeMs: { max: 9000, tolerance: 10 },
  },
});
```

**Gate on counters, not on time.** Types and instantiations do not depend on the machine: on TypeScript 5/6 they are
identical from run to run. On 7, parallel checking can make them vary slightly, so the default tolerance for counters
is 1% there. Check time depends on the runner, so give it a generous margin or leave it out.

### Known limits of the CI mode

- **The base's dependencies.** When the base is measured in a worktree, it uses the pull request's `node_modules`. A
  pull request that upgrades a typed dependency is then compared with a base that already has the upgrade. A snapshot
  recorded by the `push` trigger does not have this limit: it was measured with the base's own install.
- **TypeScript upgrades.** Counters depend on the compiler version. When a pull request changes the TypeScript
  version, a cached base is discarded and measured again with the new compiler, so the comparison shows the effect of
  the code, not of the upgrade. Outside the action, `compare` refuses to judge two snapshots of different versions.
- **TypeScript 7 counters vary between runs** (parallel checking): up to 33 types and 307 instantiations on the same
  type-fest commit. A change is judged only outside the spread of the runs, so keep `runs` at 2 or more with
  TypeScript 7. The default floors cover this variation.
- **Times.** With a cached base, time and memory are informative only. To compare times, use `compare <ref>`.
- **Pull requests from forks** get a read-only token: the comment is not posted (a warning says so), the job summary
  and the pass or fail status still work. To get the comment too, see [pull requests from forks](#pull-requests-from-forks).
- **Very large projects.** 1% of tens of millions of instantiations is still a lot, and an absolute limit has to be
  chosen for each project (see [thresholds](#thresholds)).
- **The Actions cache has not run in CI yet.** The cache path was tested by keeping the cache folder between two local
  runs of the action's scripts. `actions/cache` itself, its keys and its scopes have not been exercised on GitHub's
  runners. If it misbehaves, the base is measured in the job, and `cache: false` turns it off.
- **Adding a file with TypeScript 7** can move the counters of the rest of the program: on type-fest, one added test
  file changed `Types` by −23,372 in one measurement and +31,484 in another version of the file. Only the totals are
  compared.
- **`why` counts types created per declaration**, not instantiations, and records the 500 largest declarations per
  snapshot. A declaration below that cut on one side is left out of the attribution rather than guessed.
- **Project references** (`tsc -b`) are measured as a whole. The limits apply to the total, not to each project.
- **Windows runners** are not tested. The action's scripts are bash, which GitHub's Windows runners provide.
- The action has been tested by running its scripts locally on a git repository, with the real compilers and a
  stand-in for the GitHub API (`tests/integration/ci.test.js`). It has not yet run on GitHub's runners.

## Reading the numbers

- **Median, range and noise.** Each number is the median of N runs after a discarded warm-up run. The range is the
  min and max over those runs. A difference counts only when it is larger than the range on both sides.
- **Noise warning.** The spread of a condition is (max − min) / median of its check times. Above **10%**, `ts7`
  warns, naming the condition and its spread, in every output (terminal, JSON `ts7.warnings`, Markdown, HTML): its
  median is then less reliable. Run more times (it suggests `--runs 10`, or twice the runs already made) and close
  other applications.
- **Check time** comes from the compiler's own `--extendedDiagnostics`. TypeScript 5/6 print it in 10 ms steps. On
  TypeScript 7 it is wall time while several checkers run in parallel, so trace times, summed over checkers, can be
  larger than the check time.
- **Memory** is what the compiler reports ("Memory used": the V8 heap on 5/6, the Go heap on 7). It is not the process
  RSS, and it is not comparable between compilers.
- **Types and instantiations** measure the type-level work. They are the most stable signal for CI.
- **Several verified gains** are each measured on their own. They overlap and do not add up.

## Configuration

Optional. `typescript-perf.config.ts` (or `.mts`, `.mjs`, `.js`, or a `"typescript-perf"` field in package.json):

```ts
import { defineConfig } from "typescript-perf";

export default defineConfig({
  project: "tsconfig.app.json", // default tsconfig
  runs: 5,                      // default number of runs
  warmup: true,                 // discard a first run
  budget: { instantiations: 1_250_000 },
  failOn: ["instantiations:5%", "instantiations:+2000"], // default --fail-on of compare
});
```

Command-line options take precedence.

## JSON and API

```ts
import { analyze, why, compare, snapshot, compareSnapshots, measure, checkBudget, ts7Report, renderHtml } from "typescript-perf";

const report = await analyze({ cwd: "packages/web", runs: 5 });
for (const f of report.findings ?? []) {
  console.log(f.id, f.verification.status, f.evidence);
}
```

Every function returns plain data typed by the package (`Report`, `Finding`, `Measurement`...), the same data as
`--json`. The format is documented in [docs/schema.md](docs/schema.md) and validated against the JSON Schema in the
test suite.

## Compatibility

| | Supported | Tested in CI |
|---|---|---|
| TypeScript | 5.x, 6.0, 7.0 (`typescript`, `@typescript/native-preview`, npm aliases) | 5.9.3, 6.0.3, 7.0.2 |
| Node | 20 and later | 20, 22 |
| OS | Linux, macOS, Windows (best effort) | Ubuntu, macOS |
| Projects | single tsconfig, project references (`tsc -b`), incremental (Next.js), monorepo packages via `-p` | fixtures for each |

What `--extendedDiagnostics` prints is not the same in each compiler. The differences below were observed on the
same project (`tests/fixtures/mapped-as`) with 5.9.3, 6.0.3 and 7.0.2, and each one has a test:

| | 5.9.3 | 6.0.3 | 7.0.2 |
|---|---|---|---|
| `Types`, `Instantiations`, `Symbols`, `Memory used`, `Check time` | printed | printed | printed |
| Lines | six `Lines of ...` categories | six `Lines of ...` categories | one `Lines` total |
| Times | 10 ms steps (`0.59s`) | 10 ms steps (`0.67s`) | 1 ms steps (`0.252s`) |
| Only in this version | `ResolveLibrary time` | | `Memory allocs`, `Config time` |
| Cache sizes, `I/O Read time`, `Program time`, `printTime time` | printed | printed | not printed |
| `Check time` when tsconfig errors stop the check (`tests/fixtures/ts7-options`) | no such error with 5.9.3: printed | **omitted** | **omitted** |
| Types / instantiations for that project | 19,529 / 46,533 | 30,822 / 68,815 | 36,716 / 77,931 |

The last row is why two snapshots are compared only when they were taken with the same TypeScript version. With
7.0.2 the counters also depend on `--singleThreaded` (31,196 / 68,906 for that project) and on `--checkers`.

## Troubleshooting

**"The compiler ran out of memory".** Large type libraries need more than Node's default heap with TypeScript 5/6,
and your own `tsc` needs the same setting. typescript-perf passes `NODE_OPTIONS` to the compiler but never raises the
limit by itself, so it measures what your `tsc` does:

```sh
NODE_OPTIONS=--max-old-space-size=8192 npx typescript-perf
```

**"No TypeScript compiler found".** If TypeScript is installed under another name (for example
`"typescript6": "npm:typescript@6"`), typescript-perf lists what it found and suggests a `--tsc` path.

**"The compiler stopped on tsconfig errors".** Both compilers still print statistics when the tsconfig has errors,
but they type-check nothing. typescript-perf says so instead of reporting meaningless numbers. Fix the listed options
first. `typescript-perf ts7` shows which ones TypeScript 7 rejects.

**Numbers vary a lot between runs.** Close other heavy programs, plug in the laptop, and use `--runs 5`. Findings
that need a measured gain are not reported when the noise hides the gain: that is on purpose.

## FAQ

**Why not just `tsc --extendedDiagnostics` or `--generateTrace`?** That is where the numbers come from.
typescript-perf adds repeated runs and noise, finds the cause, tries the fix on your project, compares branches, and
turns a multi-GB trace into a list of declarations and patterns.

**Does it use the TypeScript API?** No. TypeScript 7 has no stable API yet, and typescript-perf must measure exactly
what your `tsc` does. Every format it reads is covered by tests on real outputs of 5.9, 6.0 and 7.0.

**Is it safe to run on any project?** It only runs the compiler with `--noEmit` (or emits declarations into a temporary
folder), and builds project references in a temporary copy. `compare` uses a temporary git worktree, removed at the
end.

**A finding is wrong.** Every finding lists the evidence it was built from. Please
[open an issue](https://github.com/MartinFerret/typescript-perf/issues) with the `--json` output.

## Background

The patterns come from the [TypeScript Performance Lab](https://martinferret.github.io/typescript-performance-lab/):
measured, reproducible experiments on type-checking performance.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
