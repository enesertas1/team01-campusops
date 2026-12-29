# AI Prompts

Summary of the key requests and approved steps per case (case, date, member, request, output used).

## F01 — Record detail: cross-tenant read

2026-12-30, Enes Çağrı Ertaş, Claude

- **Request:** Collect the missing before-fix evidence for the cross-tenant record read and check the results on both versions.
  **Output used:** Ran the untouched `original-pack` revision beside the remediated code, sent the same request to both, saved the traces and PostgreSQL readbacks, and wrote `tests/F01-record-tenant.test.mjs` plus the case section in `report/cases/F01.md`.

## F02 — Background export: cross-tenant leak

2026-12-30, Enes Çağrı Ertaş, Claude

- **Request:** Collect before/after evidence and a regression test for the cross-tenant background export, then document the C1 chain that links it to F01.
  **Output used:** Ran `tests/collect-F02.sh` on both stacks (the artifact readback showed `leaks_foreign_record = t` on the original code and `404` with no job on the remediated code), wrote `tests/F02-export-tenant.test.mjs`, `report/cases/F02.md` and `report/cases/C1.md`.

## F03 — Session stays usable after logout

2026-12-30, Enes Çağrı Ertaş, Claude

- **Request:** Check on both versions whether a session still works after logout.
  **Output used:** `tests/F03-session-logout.test.mjs`, which reads the session row from PostgreSQL before and after logout, and the case section in `report/cases/F03.md`.
