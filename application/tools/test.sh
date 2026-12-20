#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$CORE_DIR/compose.yaml"

START_STACK=0
SKIP_RESET=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [--up] [--no-reset] [-h|--help]

Options:
  --up         Start the Docker Compose stack before running tests
  --no-reset   Skip running reset.sh before executing smoke tests
  -h, --help   Show this help message

Environment variables:
  PACK_CONFIG_PATH  Path to pack student config (*.student.json)
  CAMPUSOPS_PORT    Host proxy port (default: 8080)
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --up)
      START_STACK=1
      ;;
    --no-reset)
      SKIP_RESET=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[test] ERROR: Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

# Detect docker compose command with fallback to docker-compose (matches reset.sh)
if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD=(docker-compose)
elif [ -x /opt/homebrew/bin/docker-compose ]; then
  COMPOSE_CMD=(/opt/homebrew/bin/docker-compose)
else
  echo "[test] ERROR: Neither 'docker compose' nor 'docker-compose' is available." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[test] ERROR: 'node' is required to run smoke tests." >&2
  exit 1
fi

CAMPUSOPS_PORT="${CAMPUSOPS_PORT:-8080}"
BASE_URL="http://127.0.0.1:${CAMPUSOPS_PORT}"
HEALTH_URL="${BASE_URL}/proxy/healthz"

# Resolve pack config path (supports standalone pack bundles and monorepo layout)
if [ -n "${PACK_CONFIG_PATH:-}" ]; then
  RAW_PACK_PATH="$PACK_CONFIG_PATH"
elif [ -f "$CORE_DIR/pack.student.json" ]; then
  RAW_PACK_PATH="$CORE_DIR/pack.student.json"
elif [ -f "./pack.student.json" ]; then
  RAW_PACK_PATH="./pack.student.json"
else
  RAW_PACK_PATH="$CORE_DIR/pack.student.json"
fi

resolve_abs_path() {
  local target="$1"
  if [ -f "$target" ]; then
    echo "$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
    return 0
  fi
  if [ -f "$CORE_DIR/$target" ]; then
    echo "$(cd "$(dirname "$CORE_DIR/$target")" && pwd)/$(basename "$target")"
    return 0
  fi
  return 1
}

if ! PACK_ABS_PATH="$(resolve_abs_path "$RAW_PACK_PATH")"; then
  echo "[test] ERROR: Pack config not found: $RAW_PACK_PATH" >&2
  exit 1
fi

export PACK_CONFIG_PATH="$PACK_ABS_PATH"
export CAMPUSOPS_PORT

compose() {
  "${COMPOSE_CMD[@]}" -f "$COMPOSE_FILE" "$@"
}

check_http_ok() {
  node -e "fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "$1" >/dev/null 2>&1
}

echo "[test] Using compose command: ${COMPOSE_CMD[*]}"
echo "[test] Pack config: $PACK_ABS_PATH"
echo "[test] Base URL: $BASE_URL"

if [ "$START_STACK" -eq 1 ]; then
  echo "[test] Starting CampusOps stack (--up)..."
  compose up -d
  echo "[test] Waiting for proxy and API readiness at $HEALTH_URL..."
  READY=0
  for _ in $(seq 1 60); do
    if check_http_ok "$HEALTH_URL" && check_http_ok "${BASE_URL}/api/meta"; then
      READY=1
      break
    fi
    sleep 1
  done
  if [ "$READY" -ne 1 ]; then
    echo "[test] ERROR: Stack did not become reachable at $HEALTH_URL within 60s." >&2
    exit 1
  fi
else
  if ! check_http_ok "$HEALTH_URL"; then
    echo "[test] ERROR: CampusOps proxy is not reachable at $HEALTH_URL." >&2
    echo "[test] Start the stack first:" >&2
    echo "[test]   PACK_CONFIG_PATH=\"$PACK_ABS_PATH\" ${COMPOSE_CMD[*]} -f \"$COMPOSE_FILE\" up -d" >&2
    echo "[test] Or run this script with '--up' to start the stack automatically." >&2
    exit 1
  fi
fi

if [ "$SKIP_RESET" -eq 0 ]; then
  echo "[test] Running reset.sh for a deterministic clean database..."
  bash "$SCRIPT_DIR/reset.sh"
else
  echo "[test] Skipping reset.sh (--no-reset)."
fi

echo "[test] Executing functional smoke tests..."
CAMPUSOPS_BASE_URL="$BASE_URL" \
PACK_CONFIG_PATH="$PACK_ABS_PATH" \
node "$CORE_DIR/tests/smoke.mjs"
