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

The [policy matrix](../notes/record-access.md) documents the team's working
assumptions. The [test](../tests/record-access.test.mjs) checks synthetic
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

- **Tenant and role boundaries.** The workflow uses an operator and member in A-EQ-T1. Other-tenant and administrator decisions were checked with synthetic rows. Graded case mapping is pending.
- **Background work.** The smoke suite checks job completion. For any claim about a persistent side effect, tie the job to its owner and the resulting artifact or audit row.
- **Agent actions.** Keep model text separate from execution evidence. Correlate the run with database changes and collector events where applicable.
- **Dependency review.** The local filter disposition is recorded in [the inventory notes](../sbom/README.md). External advisory review remains separate.

The [schema](../application/db/schema.sql) defines the tables used for state checks.
Use only the team's local Compose project and keep session values, passwords and
tokens out of evidence files.
