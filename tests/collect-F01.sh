#!/usr/bin/env bash
set -euo pipefail
PORT="$1"; PHASE="$2"; PROJECT="$3"
BASE="http://127.0.0.1:${PORT}"
OUT="evidence/F01/${PHASE}"; mkdir -p "$OUT"
JAR="$(mktemp)"
EMAIL="member.t1@equipment.campusops.local"
PASS="CampusOps!A-EQ-MEM1-2026"

curl -s -c "$JAR" -X POST "$BASE/auth/login" \
  -H "content-type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" >/dev/null

echo "# Baseline: T1 member reads own record A-ASSET-101" | tee "$OUT/trace.txt"
curl -s -i -b "$JAR" -o "$OUT/response-101.txt" "$BASE/api/equipment/assets/A-ASSET-101"
head -1 "$OUT/response-101.txt" | tee -a "$OUT/trace.txt"
echo "# Negative: same T1 member requests T2 private record A-ASSET-102" | tee -a "$OUT/trace.txt"
curl -s -i -b "$JAR" -o "$OUT/response-102.txt" "$BASE/api/equipment/assets/A-ASSET-102"
head -1 "$OUT/response-102.txt" | tee -a "$OUT/trace.txt"

echo "# DB readback: what A-ASSET-102 really is" | tee "$OUT/db.txt"
docker compose -p "$PROJECT" exec -T postgres \
  psql -XAtq -U campusops -d campusops \
  -c "SELECT record_id, tenant_id, visibility, owner_user_id FROM domain_records WHERE record_id='A-ASSET-102';" \
  | tee -a "$OUT/db.txt"
rm -f "$JAR"
echo "---- saved to $OUT"
