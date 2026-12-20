#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$CORE_DIR/compose.yaml"

# Detect docker compose command with fallback to docker-compose
if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD=(docker-compose)
elif [ -x /opt/homebrew/bin/docker-compose ]; then
  COMPOSE_CMD=(/opt/homebrew/bin/docker-compose)
else
  echo "[reset] ERROR: Neither 'docker compose' nor 'docker-compose' is available." >&2
  exit 1
fi

POSTGRES_DB="${POSTGRES_DB:-campusops}"
POSTGRES_USER="${POSTGRES_USER:-campusops}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-campusops_local_dev}"
RAW_PACK_PATH="${PACK_CONFIG_PATH:-$CORE_DIR/pack.student.json}"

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
  echo "[reset] ERROR: Pack config not found: $RAW_PACK_PATH" >&2
  exit 1
fi

export PACK_CONFIG_PATH="$PACK_ABS_PATH"

compose() {
  "${COMPOSE_CMD[@]}" -f "$COMPOSE_FILE" "$@"
}

echo "[reset] Using compose command: ${COMPOSE_CMD[*]}"
echo "[reset] Pack config: $PACK_ABS_PATH"

# 1. Verify postgres is running and wait for readiness
PG_CID="$(compose ps -q postgres | head -n 1)"
if [ -z "$PG_CID" ]; then
  echo "[reset] ERROR: 'postgres' container is not running. Start the stack first." >&2
  exit 1
fi

echo "[reset] Waiting for PostgreSQL readiness..."
for _ in $(seq 1 30); do
  if compose exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! compose exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
  echo "[reset] ERROR: PostgreSQL did not become ready in time." >&2
  exit 1
fi

# Detect active Docker network from postgres container
DOCKER_NET="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$PG_CID" | awk '{print $1}')"
if [ -z "$DOCKER_NET" ]; then
  echo "[reset] ERROR: Failed to detect Docker network for postgres container." >&2
  exit 1
fi
echo "[reset] Detected Docker network: $DOCKER_NET"

# 2. Apply idempotent schema
echo "[reset] Applying db/schema.sql..."
compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$CORE_DIR/db/schema.sql" >/dev/null

# 3. Build and run deterministic TypeScript seeder inside Docker network
echo "[reset] Running db/seed.ts..."
docker build -q -t campusops-db-seeder:local "$CORE_DIR/db" >/dev/null
docker run --rm \
  --network "$DOCKER_NET" \
  -v "$PACK_ABS_PATH:/config/pack.student.json:ro" \
  -e "DATABASE_URL=postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}" \
  -e "PACK_CONFIG_PATH=/config/pack.student.json" \
  campusops-db-seeder:local

# 4. Flush Redis queue
QUEUE_CID="$(compose ps -q queue | head -n 1)"
if [ -n "$QUEUE_CID" ]; then
  echo "[reset] Flushing Redis queue (FLUSHALL)..."
  compose exec -T queue redis-cli FLUSHALL >/dev/null
else
  echo "[reset] WARN: 'queue' container is not running; skipping Redis FLUSHALL."
fi

# 5. Reset collector inside Docker network
COLLECTOR_CID="$(compose ps -q collector | head -n 1)"
if [ -n "$COLLECTOR_CID" ]; then
  echo "[reset] Calling POST http://collector:3006/reset..."
  docker run --rm --network "$DOCKER_NET" campusops-db-seeder:local \
    node -e "fetch('http://collector:3006/reset',{method:'POST'}).then(async r=>{const t=await r.text(); if(!r.ok){console.error(t);process.exit(1);} console.log('[reset] collector reset:', t);}).catch(e=>{console.error(e);process.exit(1);})"
else
  echo "[reset] WARN: 'collector' container is not running; skipping collector reset."
fi

# 6. Health checks for running services
echo "[reset] Running health checks..."
compose exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null
echo "[reset] OK: postgres"

if [ -n "$QUEUE_CID" ]; then
  REDIS_PING="$(compose exec -T queue redis-cli ping | tr -d '\r\n')"
  if [ "$REDIS_PING" != "PONG" ]; then
    echo "[reset] ERROR: Redis health check failed (got '$REDIS_PING')" >&2
    exit 1
  fi
  echo "[reset] OK: queue (PONG)"
fi

check_http_service() {
  local svc="$1"
  local url="$2"
  local cid
  cid="$(compose ps -q "$svc" | head -n 1)"
  if [ -n "$cid" ]; then
    docker run --rm --network "$DOCKER_NET" campusops-db-seeder:local \
      node -e "fetch('${url}').then(async r=>{if(!r.ok){console.error(await r.text());process.exit(1);}}).catch(e=>{console.error(e);process.exit(1);})"
    echo "[reset] OK: $svc ($url)"
  fi
}

check_http_service "internal-service" "http://internal-service:3005/healthz"
check_http_service "collector" "http://collector.campusops.internal:3006/healthz"
check_http_service "api" "http://api:3000/healthz"
check_http_service "fake-llm" "http://fake-llm:3007/healthz"
check_http_service "agent-service" "http://agent-service:3008/healthz"
check_http_service "proxy" "http://proxy:8080/proxy/healthz"

echo "[reset] CampusOps environment reset complete."
