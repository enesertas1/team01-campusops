# Record access policy

Team 01, Pack A. Design note for the shared record policy. The security results
are in [F01](../report/cases/F01.md), [F02](../report/cases/F02.md),
[F06](../report/cases/F06.md), [F08](../report/cases/F08.md) and
[F12](../report/cases/F12.md).

A session identifies the caller. Record access decides what that caller may do
with one equipment record. A member who can reserve a shared asset is not
automatically allowed to edit it or change its workflow state.

## Policy

The pack defines the visibility values `private` and `tenant`. It does not
provide a full role matrix. The team chose the following rules.

| Record and user | Read | Note | Reserve | Edit | Submit or revise | Approve | Change visibility |
|---|---|---|---|---|---|---|---|
| Owner with role member | Yes | Yes | Yes | Yes | Yes | No | Yes |
| Shared record, another member | Yes | Yes | Yes | No | No | No | No |
| Shared record, operator or administrator | Yes | Yes | Yes | Yes | Yes | Yes | No |
| Private record, anyone except the owner | No | No | No | No | No | No | No |
| User of another tenant | No | No | No | No | No | No | No |

An operator or administrator who owns a record can also approve it. The account
must be active and belong to the current tenant. Submit, revise and approve are
explained in [F08](../report/cases/F08.md). The note column covers normal notes.
[Internal notes](browser-checks.md) also need the operator or administrator role.

## Where the decision is made

- `campusops_record_allowed` in the [schema](../application/db/schema.sql)
  combines tenant, ownership, visibility and action. Unknown actions are denied.
- The [record API](../application/services/api/src/routes/records.ts) filters
  list and detail queries and applies the policy to notes, updates, reservations
  and transitions.
- [GraphQL](../application/services/api/src/routes/graphql.ts) and
  [reports](../application/services/api/src/routes/operations.ts) use the same
  read rule. The [worker](../application/services/worker/src/handlers.ts) checks
  the policy again for the job creator at export time. A bulk export is visible
  only to its owner.
- The [agent service](../application/services/agent-service/src/db.ts) loads the
  record with the tenant and user. The
  [record page](../application/services/web/src/pages/RecordDetailPage.tsx) uses
  the permissions returned by the server, and the API checks them again.

## Verification

The [test](../tests/record-access.test.mjs) has two parts.

1. **Policy matrix.** Ten synthetic combinations of owner, tenant and role are
   passed to the database function. Existing records do not change.
2. **Record lifecycle.** A custodian creates a shared record. A member adds a
   note and reserves one unit. The owner then makes the record private. The test
   compares lists, details, reports and exports of both users in PostgreSQL.

In the first run the owner's JSON export had 9 records and the member's had 8.
The private record appeared once in the owner's file and not in the member's.
After the refused requests, quota stayed 1, notes 1, ledger rows 1 and
transitions 0. The [extended test](../evidence/drafts/record-ui/regression.txt)
adds an internal note and shows that the member sees only the normal note.

[First baseline](../evidence/drafts/record-access/before.txt) ·
[Smoke run](../evidence/drafts/record-access/smoke.txt) ·
[Regression run](../evidence/drafts/record-access/regression.txt)

## Limits

A file that was downloaded earlier cannot be recalled when the record becomes
private.
