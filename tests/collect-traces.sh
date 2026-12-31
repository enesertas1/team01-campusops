#!/usr/bin/env bash
# Save raw request, response and PostgreSQL traces for each case.
# Usage: bash tests/collect-traces.sh before|after F03 F05 ...
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
phase="$1"; shift
case "$phase" in
  before) export COMPOSE_PROJECT_NAME=campusops-team01-before ;;
  after) export COMPOSE_PROJECT_NAME=campusops-team01 ;;
  *) echo "Use before or after" >&2; exit 1 ;;
esac
node="$(command -v node.exe || command -v node)"
for id in "$@"; do
  files=(tests/"$id"-*.test.mjs)
  export TRACE_FILE="evidence/$id/$phase/http-trace.txt"
  mkdir -p "$(dirname "$TRACE_FILE")"; : > "$TRACE_FILE"
  out=$("$node" --test --test-reporter=tap --test-concurrency=1 "${files[@]}" 2>&1)
  echo "$id $phase | $(grep -E '^# (pass|fail) ' <<<"$out" | tr '\n' ' ')| $(grep -c '^> [A-Z]* /' "$TRACE_FILE") requests, $(grep -c '^PostgreSQL> ' "$TRACE_FILE") readbacks"
done
