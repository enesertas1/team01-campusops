# Security controls for Pack A

The [diagram](trust-boundaries.pdf) shows selected flows from the ten services in
`application/compose.yaml`. Its arrows represent logical data flow. The services
share one bridge, so the grouping does not imply network isolation. Regenerate
the PDF with `python architecture/diagram.py` using Python 3 and ReportLab.

## Controls checked on the local stack

| Boundary | Check | Evidence |
|---|---|---|
| Host to proxy | The Compose configuration publishes only proxy port 8080 on IPv4 loopback. The test client reads the published port from Compose, checks Pack A and rejects redirects. | [Build checks](../tests/build.test.mjs), [local client](../tests/local.mjs) |
| Image to process | All eight application containers run PID 1 with effective UID 1000 in the recorded run. The seeder also specifies `USER node` in its Dockerfile. | [Runtime output](../evidence/baseline/regression-after-build.txt), [seeder](../application/db/Dockerfile) |
| Source to image | Each Node build uses its lockfile and disables dependency lifecycle scripts during installation. The runtime test compares indexed package paths and installed versions with production entries in the lockfiles. | [Build checks](../tests/build.test.mjs), [inventory scope](../sbom/README.md) |
| Browser session to API | Member login increases the active session count by one. Logout returns it to the previous count, and the API reports the client as signed out. | [Session checks](../tests/session.test.mjs), [database counts](../evidence/baseline/regression-after-build.txt) |
| API to PostgreSQL | An anonymous note request leaves zero rows with the test marker. A signed-in member creates one row on an owned record with the expected author and tenant. Logout preserves it. | [Session checks](../tests/session.test.mjs), [database counts](../evidence/baseline/regression-after-build.txt) |

## Controls verified per case

Each control was tested on the original and the remediated code. The case report
links the evidence.

| Boundary | Control | Enforcement point | Case |
|---|---|---|---|
| Client to API | Revoked sessions are refused on every protected route | `activeSession` in `auth.ts` | [F03](../report/cases/F03.md) |
| Client to API | Tokens need a valid HS256 signature and an active session | `verifyAccessToken` in `auth.ts` | [F05](../report/cases/F05.md) |
| Client to API | OAuth codes are bound to a registered redirect and scope, PKCE is verified, and a code is redeemed only by its own client | `handleOAuthAuthorize`/`handleOAuthCallback` in `auth.ts` | [F04](../report/cases/F04.md) |
| Client to API | Workflow steps are defined on the server and approval needs a staff role | `workflowTargets` in `records.ts` | [F08](../report/cases/F08.md) |
| Client to API | Report filters accept only known fields. The flagged component is removed. | `reportFilter.ts` | [F15](../report/cases/F15.md) |
| Viewer's browser | Note and record text is sanitized with an allowlist, and the page sets a nonce-based CSP | `SafeNote.tsx`, `web/server.mjs` | [F10](../report/cases/F10.md) |
| Request header to URL | Recovery links are built from the canonical origin, not request headers; the response is not cached | `handleRecoverLink` in `auth.ts`, proxy cache | [F11](../report/cases/F11.md) |
| API to data | Record access depends on tenant, ownership and visibility | `campusops_record_allowed` in `schema.sql` | [F01](../report/cases/F01.md), [F06](../report/cases/F06.md) |
| API to data | Search text is a bound parameter | List query in `records.ts` | [F07](../report/cases/F07.md) |
| API to data | Quota check and update are one statement, with a database constraint | Reserve query in `records.ts`, `schema.sql` | [F09](../report/cases/F09.md) |
| API to data | Downloads stay in the caller's tenant and are sent as attachments | `handleGetArtifact` in `operations.ts` | [F12](../report/cases/F12.md) |
| API to worker | XML imports with a DTD or entity declaration are refused | `handleXmlImportJob` in the worker's `handlers.ts` | [F13](../report/cases/F13.md) |
| Worker to external hosts | URL previews open only allowed HTTPS hosts. Every resolved address and every redirect is checked | `FETCH_ALLOWED_HOSTS` in `compose.yaml`, `fetchAllowedUrl` in the worker's `handlers.ts` | [F14](../report/cases/F14.md) |
| Worker to internal service | Each endpoint checks the scope of the caller. The worker signs 60-second tokens limited to the status scope | `requireScope` in `internal-service`, `handleInternalProbeJob` in the worker | [F16](../report/cases/F16.md) |
| Model output to action | The assistant needs a staff role and an explicit approval before it runs a tool | `evaluateToolPolicy` in `policy.ts` | [F18](../report/cases/F18.md) |
| Model run to network | Summarization is read-only and makes no outbound send; note and record text are framed as untrusted data | summarize handler in `agent-service` | [F17](../report/cases/F17.md) |
| API to data | The assistant's run history follows the record access rule | `db.ts` in `agent-service` | [F18](../report/cases/F18.md) |
| Queue to worker | Exports are checked for the job creator, not for a tenant in the request | Export route and `handlers.ts` | [F02](../report/cases/F02.md), [C1](../report/cases/C1.md) |
| API to data | Job lists and job results stay in the caller's tenant for every role | Job queries in `operations.ts` and `graphql.ts` | [F16](../report/cases/F16.md) |

Refused workflow steps, refused reservations, refused assistant actions and rejected report filters write a
row to `audit_logs`.

## Identity and session lifetime

The [API](../application/services/api/src/auth.ts) generates a fresh session
and a separate login reference on password authentication. The cookie and
the signed login token use the same active session row. The account must still be
active and its tenant and role must match. Reauthentication replaces the
presented browser session. Logout records revocation without closing the
member's independent browser session.

The [identity tests](../tests/identity.test.mjs) exercise the two credentials
separately and compare PostgreSQL counts. The [temporary fixture](../tests/fixtures/identity-policy.cjs)
checks account changes with the compiled API middleware in an isolated
transaction. See [results](../evidence/drafts/identity/regression.txt).
Resource-specific permissions and the independent OAuth grant lifecycle
require separate verification.

## Record access

The [schema](../application/db/schema.sql) defines the record and artifact
authorization functions. Queries supply the signed-in user's tenant and ID,
or the saved job creator for background work. The policy checks active
membership, ownership, visibility and action. The API returns the transition
permission to the web client and checks it again on submission.

The [policy matrix](../notes/record-access.md) documents the rules chosen by the
team. The [test](../tests/record-access.test.mjs) checks synthetic
decisions and a disposable record through REST, GraphQL, reporting and exports.
The [readbacks](../evidence/drafts/record-access/regression.txt) include the
persisted quota, notes, ledger and export counts.

The [browser run](../notes/browser-checks.md) compares two separate Chrome
contexts on one shared record. Internal notes require staff status and record
access. REST and GraphQL share a note reader. The worker preview and local
assistant omit internal notes even for staff. See the [regression log](../evidence/drafts/record-ui/regression.txt).

## Report filtering

The [report filter checks](../tests/report-filter.test.mjs) compare the API result with the member's
record and new audit events in PostgreSQL. The [after run](../evidence/drafts/report-filter/after.txt)
covers valid structured searches and rejected inputs. The original fixture stays
in the source inventory for comparison.

## Verification still needed

- **Host and cache scenario:** C2.
- **URL preview to internal service scenario:** C3.
- **Agent scenarios:** C4. Compare each run with database changes and collector events.
- **Dependencies:** the pack component is covered by F15. No external advisory scan was performed.

The [schema](../application/db/schema.sql) defines the tables used for state checks.
Use only the team's local Compose project and keep session values, passwords and
tokens out of evidence files.
