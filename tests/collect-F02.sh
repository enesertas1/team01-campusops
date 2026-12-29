#!/usr/bin/env bash
# F02 - cross-tenant export. A T1 member asks the background worker to export
# a T2 private record. before: the worker writes it into the member's artifact.
set -euo pipefail
PORT="$1"; PHASE="$2"; PROJECT="$3"
BASE="http://127.0.0.1:${PORT}"
OUT="evidence/F02/${PHASE}"; mkdir -p "$OUT"
JAR="$(mktemp)"
EMAIL="member.t1@equipment.campusops.local"
PASS="CampusOps!A-EQ-MEM1-2026"
FOREIGN="A-ASSET-102"; FTENANT="A-EQ-T2"
TR="$OUT/trace.txt"

login=$(curl -s -c "$JAR" -X POST "$BASE/auth/login" -H "content-type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}")
CSRF=$(printf '%s' "$login" | sed -n 's/.*"csrfToken":"\([^"]*\)".*/\1/p')

echo "# Negative: T1 member queues an export of T2 private record $FOREIGN" | tee "$TR"
curl -s -i -b "$JAR" -X POST "$BASE/api/equipment/exports" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d "{\"recordId\":\"$FOREIGN\",\"tenantId\":\"$FTENANT\",\"format\":\"json\"}" \
  -o "$OUT/export-request.txt"
head -1 "$OUT/export-request.txt" | tee -a "$TR"

JOB=$(grep -oE '"(job_id|jobId)":"[^"]*"' "$OUT/export-request.txt" | head -1 | sed -n 's/.*":"\([^"]*\)".*/\1/p' || true)
if [ -n "${JOB:-}" ]; then
  echo "# Job queued: $JOB -- polling up to 15s" | tee -a "$TR"
  for i in $(seq 1 30); do
    st=$(curl -s -b "$JAR" "$BASE/api/equipment/exports/$JOB" | grep -oE '"status":"[^"]*"' | head -1 | sed -n 's/.*":"\([^"]*\)".*/\1/p')
    echo "  poll $i: $st" >> "$TR"
    [ "$st" = "completed" ] && break; sleep 0.5
  done
  echo "# DB readback: artifact ART-EXP-$JOB (owner, and does it leak $FOREIGN?)" | tee "$OUT/db.txt"
  docker compose -p "$PROJECT" exec -T postgres psql -XAtq -U campusops -d campusops -c \
    "SELECT artifact_id, owner_user_id, tenant_id,
       (content_text LIKE '%$FOREIGN%') AS leaks_foreign_record
     FROM artifacts WHERE artifact_id='ART-EXP-$JOB';" | tee -a "$OUT/db.txt"
else
  echo "# No job was created (request was refused)." | tee -a "$TR"
  echo "# DB readback: jobs and artifacts of A-EQ-T1-MEMBER that hold $FOREIGN" | tee "$OUT/db.txt"
  docker compose -p "$PROJECT" exec -T postgres psql -XAtq -U campusops -d campusops -c \
    "SELECT 'export_jobs_for_foreign_record', count(*) FROM async_jobs
       WHERE created_by_user_id='A-EQ-T1-MEMBER' AND payload::text LIKE '%$FOREIGN%'
     UNION ALL
     SELECT 'artifacts_with_foreign_record', count(*) FROM artifacts
       WHERE owner_user_id='A-EQ-T1-MEMBER' AND content_text LIKE '%$FOREIGN%';" | tee -a "$OUT/db.txt"
fi
rm -f "$JAR"
echo "---- saved to $OUT"
