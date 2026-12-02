#!/usr/bin/env bash
# The measuring step of the typescript-perf GitHub Action (see ../action.yml).
#
# Pull request: snapshot the head, take the base snapshot from the cache or, when
#   the cache has none that fits, measure the base commit in a git worktree, then
#   compare the two.
# Any other event (a push to main): snapshot the head and leave it for the cache,
#   so that later pull requests find their base already measured.
#
# Inputs (environment): MODE (pr | snapshot), PROJECT, RUNS, FAIL_ON, WHY, TSC, VERSION,
#   BASE_SHA or BASE_REF (pr), PR_NUMBER (optional), OUT (work directory; OUT/cache is the cached folder).
# TYPESCRIPT_PERF_CLI replaces `npx typescript-perf@VERSION` (the test suite uses it).
set -euo pipefail

: "${MODE:?}" "${OUT:?}"
PROJECT="${PROJECT:-tsconfig.json}"
RUNS="${RUNS:-3}"
WHY="${WHY:-false}"
GITHUB_OUTPUT="${GITHUB_OUTPUT:-/dev/null}"
GITHUB_STEP_SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
mkdir -p "$OUT/cache"
# The pull request's number travels with the report, for a workflow_run workflow that posts the comment (forks).
case "${PR_NUMBER:-}" in '' | *[!0-9]*) ;; *) echo "$PR_NUMBER" > "$OUT/pr-number.txt" ;; esac

cli() {
  if [ -n "${TYPESCRIPT_PERF_CLI:-}" ]; then
    # shellcheck disable=SC2086
    $TYPESCRIPT_PERF_CLI "$@"
  else
    npx --yes "typescript-perf@${VERSION:?}" "$@"
  fi
}

snapshot_args=(snapshot --project "$PROJECT" --runs "$RUNS")
[ "$WHY" = "true" ] && snapshot_args+=(--why)
# A compiler other than the project's own "typescript" (e.g. a TypeScript 7 installed under another name).
[ -n "${TSC:-}" ] && snapshot_args+=(--tsc "$TSC")

die() {
  echo "::error::typescript-perf: $1"
  [ -n "${2:-}" ] && [ -f "$2" ] && cat "$2"
  exit 2
}

echo "::group::typescript-perf: snapshot of this commit"
cli "${snapshot_args[@]}" --out "$OUT/head.json" --markdown > "$OUT/head.md" 2> "$OUT/head.log" || die "could not measure this commit" "$OUT/head.log"
cat "$OUT/head.log"
echo "::endgroup::"

if [ "$MODE" != "pr" ]; then
  cp "$OUT/head.json" "$OUT/cache/snapshot.json"
  cp "$OUT/head.md" "$OUT/comment.md"
  cat "$OUT/comment.md" >> "$GITHUB_STEP_SUMMARY"
  {
    echo "report=$OUT/head.json"
    echo "failed=false"
    echo "save-cache=true"
    echo "base-source=none"
  } >> "$GITHUB_OUTPUT"
  exit 0
fi

# The base commit: the pull request's base, or the ref given as input.
if [ -z "${BASE_SHA:-}" ]; then
  [ -n "${BASE_REF:-}" ] || die "no base to compare with (set the 'base' input outside pull requests)"
  git fetch --no-tags --depth=1 origin "$BASE_REF" > /dev/null 2>&1 || true
  BASE_SHA=$(git rev-parse --verify "FETCH_HEAD^{commit}" 2> /dev/null || git rev-parse --verify "$BASE_REF^{commit}" 2> /dev/null) || die "cannot resolve the base ref '$BASE_REF'"
fi

# A cached snapshot is used only when it is this base, measured the way the head was:
# same commit, same compiler version, same tsconfig, and declarations when --why needs them.
# Anything else (no cache, unreadable file, other compiler) means: measure the base here.
base_source=worktree
if [ -f "$OUT/cache/snapshot.json" ]; then
  reason=$(BASE="$OUT/cache/snapshot.json" HEAD_FILE="$OUT/head.json" SHA="$BASE_SHA" NEED_WHY="$WHY" node -e '
    const fs = require("fs");
    let b, h;
    try { b = JSON.parse(fs.readFileSync(process.env.BASE, "utf8")); h = JSON.parse(fs.readFileSync(process.env.HEAD_FILE, "utf8")); }
    catch (e) { console.log("it is not valid JSON"); process.exit(0); }
    const bad =
      b.schema !== "typescript-perf/v1" || !b.measurement || !b.snapshot ? "it is not a typescript-perf snapshot"
      : b.snapshot.sha !== process.env.SHA ? "it was taken on another commit"
      : b.measurement.compiler.version !== h.measurement.compiler.version ? `it was measured with TypeScript ${b.measurement.compiler.version}, this commit uses ${h.measurement.compiler.version}`
      : b.measurement.project !== h.measurement.project || b.measurement.mode !== h.measurement.mode ? "it measured another tsconfig"
      : b.measurement.warnings.length ? "its compiler run did not type-check"
      : process.env.NEED_WHY === "true" && !b.snapshot.declarations ? "it has no declarations for why"
      : "";
    console.log(bad);
  ' 2> /dev/null || echo "it could not be read")
  if [ -z "$reason" ]; then
    cp "$OUT/cache/snapshot.json" "$OUT/base.json"
    base_source=cache
    echo "typescript-perf: base snapshot of ${BASE_SHA:0:7} restored from the cache"
  else
    echo "typescript-perf: cached base snapshot ignored ($reason); measuring the base in a worktree"
  fi
fi

if [ "$base_source" = "worktree" ]; then
  echo "::group::typescript-perf: snapshot of the base (${BASE_SHA:0:7})"
  git cat-file -e "$BASE_SHA^{commit}" 2> /dev/null || git fetch --no-tags --depth=1 origin "$BASE_SHA" > "$OUT/fetch.log" 2>&1 || die "could not fetch the base commit $BASE_SHA" "$OUT/fetch.log"
  cli "${snapshot_args[@]}" --ref "$BASE_SHA" --out "$OUT/base.json" --markdown > /dev/null 2> "$OUT/base.log" || die "could not measure the base commit $BASE_SHA" "$OUT/base.log"
  cat "$OUT/base.log"
  echo "::endgroup::"
  cp "$OUT/base.json" "$OUT/cache/snapshot.json"
fi

args=(compare "$OUT/base.json" "$OUT/head.json")
# "none" (or an empty input): report only, never fail on the comparison.
[ -n "${FAIL_ON:-}" ] && [ "$FAIL_ON" != "none" ] && args+=(--fail-on "$FAIL_ON")
set +e
cli "${args[@]}" --markdown --json-file "$OUT/report.json" > "$OUT/comment.md" 2> "$OUT/compare.log"
code=$?
set -e
if [ "$code" -ge 2 ] || [ ! -s "$OUT/report.json" ]; then die "compare failed (exit $code)" "$OUT/compare.log"; fi

if [ "$base_source" = "cache" ]; then
  printf '\n<sub>Base snapshot restored from the cache.</sub>\n' >> "$OUT/comment.md"
else
  printf '\n<sub>Base measured in this job, in a git worktree with this commit'"'"'s node_modules.</sub>\n' >> "$OUT/comment.md"
fi
cat "$OUT/comment.md" >> "$GITHUB_STEP_SUMMARY"
{
  echo "report=$OUT/report.json"
  echo "failed=$([ "$code" = 1 ] && echo true || echo false)"
  echo "save-cache=$([ "$base_source" = "worktree" ] && echo true || echo false)"
  echo "base-source=$base_source"
} >> "$GITHUB_OUTPUT"
