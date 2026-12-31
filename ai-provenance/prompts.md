# AI Prompts

Summary of the AI-assisted work per case (case, date, member, task, output used).

## F01 — Record detail: cross-tenant read

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Collect the missing before-fix evidence for the cross-tenant record read and check the results on both versions.
  **Output used:** Ran the untouched `original-pack` revision beside the remediated code, sent the same request to both, saved the traces and PostgreSQL readbacks, and wrote `tests/F01-record-tenant.test.mjs` plus the case section in `report/cases/F01.md`.

## F02 — Background export: cross-tenant leak

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Collect before/after evidence and a regression test for the cross-tenant background export, then document the C1 chain that links it to F01.
  **Output used:** Ran `tests/collect-F02.sh` on both stacks (the artifact readback showed `leaks_foreign_record = t` on the original code and `404` with no job on the remediated code), wrote `tests/F02-export-tenant.test.mjs`, `tests/C1-read-to-export.test.mjs`, `report/cases/F02.md` and `report/cases/C1.md`.

## F03 — Session stays usable after logout

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether a session still works after logout.
  **Output used:** `tests/F03-session-logout.test.mjs`, which reads the session row from PostgreSQL before and after logout, and the case section in `report/cases/F03.md`.

## F04 — OAuth authorization-code flow is unbound and unverified

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Review the OAuth authorization-code flow for redirect_uri, scope, PKCE and code binding, and prove each on both versions.
  **Output used:** The checks in `application/services/api/src/auth.ts`, `tests/F04-oauth-flow.test.mjs`, and the case section in `report/cases/F04.md`. The GraphQL introspection hardening from the same review moved to `tests/graphql-introspection.test.mjs`.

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

## F10 — Note text runs as HTML, and no CSP

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Check whether note text runs as HTML in a viewer's browser, add the missing Content-Security-Policy, and keep note formatting while removing the risk.
  **Output used:** The `SafeNote` component (DOMPurify) and the CSP in `application/services/web/server.mjs`, `tests/record-notes-xss-static.test.mjs`, and the case section in `report/cases/F10.md`.

## F11 — Recovery link host poisoning and cached reset links

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Check whether a request header can poison the password-recovery link and whether the reset response can be cached, and compare with the Week 8 reset-poisoning guidance.
  **Output used:** The canonical-origin link build in `application/services/api/src/auth.ts`, the proxy cache and `no-store` changes, `tests/F11-recover-link-host.test.mjs`, and the case section in `report/cases/F11.md`.

## F12 — Artifact download escapes the tenant folder

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether a crafted download path can read another tenant's file, and review the rest of the artifact feature (upload, list, record detail, GraphQL) for the same gap.
  **Output used:** `tests/F12-artifact-path.test.mjs` and the case section in `report/cases/F12.md`. The other artifact paths already apply the tenant check. The review also led to safe download headers for uploaded files.

## F13 — XML import reads server files and internal services

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Review the XML import for external entities, prove the behavior on both versions and compare the fix with the Week 10 parser guidance.
  **Output used:** `tests/F13-xml-external-entity.test.mjs`, the DTD refusal in `application/services/worker/src/handlers.ts`, and the case section in `report/cases/F13.md`.

## F14 — URL preview reaches internal services

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Check which destinations the URL preview can open, and compare the fix with the Week 10 guidance (allowed hosts, check every resolved address, check every redirect) while the preview keeps working.
  **Output used:** The host check in `application/services/api/src/routes/operations.ts`, `fetchAllowedUrl` in `application/services/worker/src/handlers.ts`, `tests/F14-url-preview.test.mjs`, and the case section in `report/cases/F14.md`.

## F15 — Flagged report filter component is reachable

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Check on both versions whether the component flagged in the pack SBOM runs on client input, and update the inventory.
  **Output used:** `tests/F15-report-filter-component.test.mjs`, the removal status in `sbom/inventory.json`, and the case section in `report/cases/F15.md`.

## F16 — Internal service token grants more than the task needs

2026-12-31, Enes Çağrı Ertaş, Claude

- **Task:** Check what the worker can read from the internal service during a status check, and compare the fix with the Week 10 rule that an internal API verifies the caller and the scope of each action.
  **Output used:** `requireScope` in `application/services/internal-service/src/index.ts`, the status-only check in `application/services/worker/src/handlers.ts`, the tenant limit on job queries in the API, `tests/F16-internal-service-scope.test.mjs`, `tests/F16-job-results-tenant.test.mjs`, and the case section in `report/cases/F16.md`.

## C2 — Host and cache headers meet a reset link and an OAuth callback

2026-12-31, Enes Çağrı Ertaş, Claude

- **Task:** Link F11 and F04 in one session and collect the three proofs the Week 12 slide names: the cache header (MISS then HIT), the reset-link host, and the OAuth callback check.
  **Output used:** the cache-header line added to the trace helper in `tests/local.mjs`, `tests/C2-host-cache-to-oauth.test.mjs`, and the scenario section in `report/cases/C2.md`.

## C3 — URL preview into an internal service

2026-12-31, Enes Çağrı Ertaş, Claude

- **Task:** Link F14 and F16 in one member session and show the internal answer and the `/directory` access entry that the Week 12 slide asks for.
  **Output used:** `tests/C3-preview-to-internal-scope.test.mjs` and the scenario section in `report/cases/C3.md`.

## F17 — Untrusted note text in the AI summarizer

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Check whether a note can steer the AI summary or cause an outbound send, and compare the fix with the Week 12 C4 example (isolate note text, block summarize egress, collector count 0).
  **Output used:** The isolation flag and the removed egress path in `application/services/agent-service/src/{index,policy}.ts`, `tests/F17-agent-summarize-egress.test.mjs`, `tests/F17-prompt-isolation.test.mjs`, and the case section in `report/cases/F17.md`.

## F18 — The assistant runs actions without role or approval

2026-12-30 to 2026-12-31, Barış Hansu and Enes Çağrı Ertaş, Claude

- **Task:** Check whether the assistant can change a record without a staff role or an approval, compare the fix with the Week 12 example, and review the rest of the assistant for the same gap.
  **Output used:** The corrected policy in `application/services/agent-service/src/policy.ts`, `tests/F18-agent-tool-policy.test.mjs`, and the case section in `report/cases/F18.md`. The review also led to the access rule for the assistant's run history.

## C4 — Untrusted note, then an action by the assistant

2026-12-31, Enes Çağrı Ertaş, Claude

- **Task:** Link F17 and F18 on one record and collect the proof named in the Week 12 example: collector events, `agent_runs` and `domain_records.state`.
  **Output used:** `tests/C4-note-to-agent-action.test.mjs` and the scenario section in `report/cases/C4.md`.

## Raw HTTP traces

2026-12-30, Enes Çağrı Ertaş, Claude

- **Task:** Compare the collected evidence with the Week 12 requirements and add what was missing.
  **Output used:** An optional trace mode in `tests/local.mjs` and `tests/collect-traces.sh`, which save each request, response and PostgreSQL readback with credentials masked.

## Remaining boundaries: source review

2026-12-30, Barış Hansu, Claude

- **Task:** Review the boundaries that had no finished case: OAuth, recovery link and cache, URL preview and the AI assistant.
  **Output used:** Candidate fixes and tests for F04, F11, F14 and F17, plus extra hardening for GraphQL introspection and repeated reservations. The working notes are in `evidence/drafts/`. Each case gets its own entry when its evidence is complete.
