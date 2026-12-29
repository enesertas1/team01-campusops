# AI Prompts

Summary of the key requests per case (case, date, member, request, output used).

## F01 — Record detail: cross-tenant read

2026-12-30, Enes Çağrı Ertaş, Claude

- **Request:** Collect the missing before-fix evidence for the cross-tenant record read and check the results on both versions.
  **Output used:** Ran the untouched `original-pack` revision beside the remediated code, sent the same request to both, saved the traces and PostgreSQL readbacks, and wrote `tests/F01-record-tenant.test.mjs` plus the case section in `report/cases/F01.md`.
