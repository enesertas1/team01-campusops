#!/usr/bin/env bash
set -euo pipefail
[[ "$COMPOSE_PROJECT_NAME" == campusops-team01-before && "$CAMPUSOPS_PORT" == 18081 ]]
[[ "$(docker compose port proxy 8080)" == '127.0.0.1:18081' ]]
[[ -f tools/reset.sh && -f tools/test.sh ]]
unset PACK_CONFIG_PATH
# Only redirect the seeder image tag and translate the host path on Git Bash.
docker() {
  local arg
  local -a args=()
  for arg in "$@"; do
    if [[ "$arg" == campusops-db-seeder:local ]]; then
      arg=campusops-team01-before-seeder:local
    elif [[ "$arg" == *:/config/pack.student.json:ro && "$OSTYPE" == msys* ]]; then
      arg="$(cygpath -m "${arg%:/config/pack.student.json:ro}"):/config/pack.student.json:ro"
    fi
    args+=("$arg")
  done
  if [[ "$1" == run ]]; then
    MSYS_NO_PATHCONV=1 command docker "${args[@]}"
  else
    command docker "${args[@]}"
  fi
}
export -f docker
case "$1" in
  reset) bash tools/reset.sh ;;
  smoke) bash tools/test.sh --no-reset ;;
  *) exit 2 ;;
esac
