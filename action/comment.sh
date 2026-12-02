#!/usr/bin/env bash
# Post the report as one pull-request comment, or update it when it is already there.
# The comment is found by its first line, <!-- typescript-perf -->.
# Inputs (environment): GH_TOKEN, REPO, PR, BODY_FILE.
# Never fails the job: a pull request from a fork has a read-only token, and the
# report is in the job summary anyway.
set -uo pipefail

: "${REPO:?}" "${PR:?}" "${BODY_FILE:?}"
[ -s "$BODY_FILE" ] || { echo "typescript-perf: nothing to post"; exit 0; }

ids=$(gh api "repos/$REPO/issues/$PR/comments" --paginate --jq '.[] | select(.body | startswith("<!-- typescript-perf -->")) | .id') || {
  echo "::warning::typescript-perf: could not read the pull request's comments (the token needs pull-requests: write). The report is in the job summary."
  exit 0
}
id=$(printf '%s\n' "$ids" | head -n1)
if [ -n "$id" ]; then
  gh api -X PATCH "repos/$REPO/issues/comments/$id" -F "body=@$BODY_FILE" > /dev/null && echo "typescript-perf: comment $id updated" && exit 0
else
  gh api -X POST "repos/$REPO/issues/$PR/comments" -F "body=@$BODY_FILE" > /dev/null && echo "typescript-perf: comment posted" && exit 0
fi
echo "::warning::typescript-perf: could not post the comment (the token needs pull-requests: write; pull requests from forks get a read-only token). The report is in the job summary."
exit 0
