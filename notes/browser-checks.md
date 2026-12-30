# Browser checks for records and sessions

Team 01, Pack A. Local Chrome, 29 December 2026. This note documents hardening
work. It is not counted as a separate case.

Two users of the same tenant opened the same shared record. The custodian also
owns this record, so the two screens do not separate the effect of ownership
from the effect of the role. The [policy test](../tests/record-access.test.mjs)
compares them separately.

| A-ASSET-110 | [Custodian](../evidence/drafts/record-ui/owner.png) | [Member](../evidence/drafts/record-ui/member.png) |
|---|---|---|
| State change | Form available | Explanation shown |
| Reservation and normal note | Available | Available |
| Notes | 1 normal, 1 internal | 1 normal |
| Internal note checkbox | Shown | Not shown |
| Sign out, Back, old record link | Login page | Login page |

The [first browser run](../evidence/drafts/record-ui/before.txt) covered forms,
reload and session counts. It did not test internal notes or going back after
logout.

## Rules

- **After logout** the [application](../application/services/web/src/App.tsx)
  removes the protected pages. In the browser test the old record title and note
  field left the DOM for both users. The active session count in PostgreSQL went
  from 0 to 1 at login and back to 0 at logout.
- **Internal notes** can be read and written by operators and administrators who
  can access the record. A member cannot use them, even as the record owner. The
  pack does not define this rule, so it is a team decision.
  [REST](../application/services/api/src/routes/records.ts) and
  [GraphQL](../application/services/api/src/routes/graphql.ts) use the same read
  function. The [form](../application/services/web/src/pages/RecordDetailPage.tsx)
  shows the checkbox only when the server allows it.

## Evidence and limits

- The [browser test](../tests/browser/record-ui.mjs) used one Chrome session per
  user. PostgreSQL held one row for the internal note. See the
  [browser log](../evidence/drafts/record-ui/browser.txt).
- In the [service test](../tests/record-access.test.mjs) a refused internal note
  from a member left the same two rows in PostgreSQL. The
  [results](../evidence/drafts/record-ui/regression.txt) also cover the note
  counts of both APIs and the stored assistant input.
- The [preview test](../tests/fixtures/note-preview.cjs) called the compiled
  worker function directly. It did not test queue delivery.
- The [smoke run](../evidence/drafts/record-ui/smoke.txt) passed 16/16.
- The effect of internal notes on the original code was not measured.
