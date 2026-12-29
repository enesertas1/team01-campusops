# Report filter expression policy

**Unassigned draft · Pack A · Filter change verified · Security impact unconfirmed**

An authenticated member of A-EQ-T1 filtered their own equipment record through
`POST /api/equipment/reports/filter`. A second, free-form criterion changed the
result after the structured search had selected the row. The measured effect is
limited to the member's own result set. The extra condition conflicts with
the selected state, so an empty result is consistent with ordinary filtering.
This test establishes that the extra condition ran. It does not establish
unauthorized access, damage to records or arbitrary code execution.
Evidence of a security impact beyond this behavior: [EVIDENCE NEEDED].
[Baseline](../evidence/drafts/report-filter/baseline.txt) · [Before controls](../evidence/drafts/report-filter/negative-before.txt)

## Evidence from the local stack

| Request | Before the change | After the change |
|---|---|---|
| Owned record with its stored state | Audit 18 returned one record | Audit 15 returned the same record |
| Same ID with a different structured state | Audit 19 returned zero records | Audit 16 returned zero records |
| Original structured search plus the extra state comparison | Audit 20 recorded evaluation and zero matches | Audit 17 recorded a rejection without evaluation or a result set |
| Valid request after the rejection series | Not run | Audit 28 returned the owned record |

Audit IDs refer to separate runs. The smoke suite reset the local database
between them. Each run selected the member's own row from PostgreSQL. Before
each request the test saved the audit cursor, then required exactly one new
entry for that actor, tenant and report target. It compared the response IDs and the
audit count, then rechecked the original row's ID, title and state.
[Method](../tests/report-filter.test.mjs) · [Baseline](../evidence/drafts/report-filter/baseline.txt) ·
[Before controls](../evidence/drafts/report-filter/negative-before.txt) · [After controls](../evidence/drafts/report-filter/after.txt)

## Cause and change

The trust boundary is the API's interpretation of report criteria supplied by
the browser. In revision `f834325`, `application/services/api/src/routes/operations.ts`
read a second criterion at line 832 and applied it to serialized results at
line 885. The local evaluator started at line 198. The supplied component
metadata was attached separately at line 837.
[Selected source lines and blob IDs](../evidence/drafts/report-filter/source.txt)

The route now calls `application/services/api/src/reportFilter.ts` before
querying records. It maps supported fields to fixed columns and validates types,
lengths, aliases and limits. Unsupported parameters generate a rejection event.
The form accepts a keyword of up to 256 characters. The service retired the
local expression evaluator. The supplied component version remains in the
original pack for traceability. No replacement npm version is claimed.
[Source record](../evidence/drafts/report-filter/source.txt) · [Observed behavior](../evidence/drafts/report-filter/after.txt)

## Verification and remaining scope

The regression exercise covered six accepted requests and eight rejections.
The original smoke suite passed all 16 checks. The combined Node test run passed
16 tests, including the report filter test containing those 14 requests. The two totals
are separate. The UI-compatible test sends the form's JSON fields directly to
the API. It does not exercise the browser controls.
[Full regression output](../evidence/drafts/report-filter/regression.txt) ·
[Smoke output](../evidence/drafts/report-filter/smoke.txt) · [Test source](../tests/report-filter.test.mjs)

The original logs use F01 as an internal label. The Pack A case number remains unconfirmed. See the
[decision log](../ai-provenance/decisions.md) for the implementation choice and
the difference between a training fixture and a package upgrade.
