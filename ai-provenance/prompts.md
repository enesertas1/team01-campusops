# AI Prompts

Summary of the AI-assisted work per case (case, date, member, task, output used).

## F01 — Record detail: cross-tenant read

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Collect the missing before-fix evidence for the cross-tenant record read and check the results on both versions.
  **Output used:** Ran the untouched `original-pack` revision beside the remediated code, sent the same request to both, saved the traces and PostgreSQL readbacks, and wrote `tests/F01-record-tenant.test.mjs` plus the case section in `report/cases/F01.md`.

## F02 — Background export: cross-tenant leak

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Collect before/after evidence and a regression test for the cross-tenant background export, then document the C1 chain that links it to F01.
  **Output used:** Ran `tests/collect-F02.sh` on both stacks (the artifact readback showed `leaks_foreign_record = t` on the original code and `404` with no job on the remediated code), wrote `tests/F02-export-tenant.test.mjs`, `report/cases/F02.md` and `report/cases/C1.md`.

## F03 — Session stays usable after logout

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether a session still works after logout.
  **Output used:** `tests/F03-session-logout.test.mjs`, which reads the session row from PostgreSQL before and after logout, and the case section in `report/cases/F03.md`.

## F05 — Bearer token accepted without a valid signature

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether a forged `alg=none` Bearer token is accepted, using the audit log as the authoritative readback.
  **Output used:** `tests/F05-jwt-signature.test.mjs`, which forges an unsigned admin token and counts accepted `auth.token_verify` rows before and after, and the case section in `report/cases/F05.md`.

## F06 — GraphQL returns records across the tenant boundary

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether GraphQL discloses another tenant's records, by single-record query and by wildcard tenant.
  **Output used:** `tests/F06-graphql-tenant.test.mjs`, which compares the query results against the PostgreSQL count of T2 records, and the case section in `report/cases/F06.md`.

## F07 — SQL injection in the record list filter

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether the record list `filter` parameter can change the SQL query and read another tenant's records.
  **Output used:** `tests/F07-list-sqli.test.mjs`, after its first payload was corrected, and the case section in `report/cases/F07.md`.

## F08 — Workflow approval can be bypassed

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Find what was still missing in the partly fixed state transition, complete the fix and check it on both versions.
  **Output used:** Server-side workflow steps and the `approve` permission in `records.ts` and `schema.sql`, `tests/F08-workflow-transition.test.mjs`, and the case section in `report/cases/F08.md`. The first proposed rule was rejected after the smoke suite failed.

## F09 — Quota race allows overbooking

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether parallel reservations can exceed the remaining quota, and compare the fix with the approach shown in Week 12.
  **Output used:** `tests/F09-quota-race.test.mjs`, the quota constraint in `application/db/schema.sql`, and the case section in `report/cases/F09.md`.

## F12 — Artifact download escapes the tenant folder

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether a crafted download path can read another tenant's file, and review the rest of the artifact feature (upload, list, record detail, GraphQL) for the same gap.
  **Output used:** `tests/F12-artifact-path.test.mjs` and the case section in `report/cases/F12.md`. The other artifact paths already apply the tenant check. The review also led to safe download headers for uploaded files.

## F15 — Flagged report filter component is reachable

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether the component flagged in the pack SBOM runs on client input, and update the inventory.
  **Output used:** `tests/F15-report-filter-component.test.mjs`, the removal status in `sbom/inventory.json`, and the case section in `report/cases/F15.md`.

## Raw HTTP traces

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Compare the collected evidence and project files with the Week 12 requirements and add what was missing.
  **Output used:** An optional trace mode in `tests/local.mjs` and `tests/collect-traces.sh`, which save each request, response and PostgreSQL readback with credentials masked. Corrected outdated line references and status text in the reports, `README.md` and `notes/case-register.md`.

## Project notes in English

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Translate the remaining Turkish notes, check them against the current code, and remove the early identity draft after confirming that its results are kept elsewhere.
  **Output used:** English versions of the files in `notes/` and `tests/results/identity-access/`. The draft `report/identity-access.md` and its PDF were removed because the case reports replace them.
