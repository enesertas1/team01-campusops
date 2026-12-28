#!/usr/bin/env bash
# Run the supplied suite unchanged. It reseeds this Compose project's test data.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../application"
if [[ "${MSYSTEM:-}" == MINGW* || "${OSTYPE:-}" == msys* ]]; then
  # Git Bash rewrites Linux paths passed to docker.exe. Convert only the host
  # part of the seeder mount and leave the in-container path untouched.
  docker() {
    if [[ "$1" != run ]]; then
      command docker "$@"
      return
    fi
    local arg
    local -a args=()
    for arg in "$@"; do
      if [[ "$arg" == *:/config/pack.student.json:ro ]]; then
        arg="$(cygpath -m "${arg%:/config/pack.student.json:ro}"):/config/pack.student.json:ro"
      fi
      args+=("$arg")
    done
    MSYS_NO_PATHCONV=1 command docker "${args[@]}"
  }
  export -f docker
fi
if [[ "${1:-}" == "--reset-only" ]]; then
  bash tools/reset.sh
else
  bash tools/test.sh "$@"
fi
