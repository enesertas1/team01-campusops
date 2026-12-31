# Identity and session design

Team 01, Pack A. Design note for the session and token controls. The security
results are in [F03](../report/cases/F03.md) and [F05](../report/cases/F05.md).

A member may be signed in from two browsers. Signing out in the first browser
must not close the second one. The cookie and the login JWT of the first browser
must stop working together.

## What the application checks

1. **Identity.** Each password login creates a new session ID, a new CSRF value
   and a signed JWT. The JWT and the cookie point to the same session row. The
   JWT does not contain the cookie value.
2. **Account.** On each protected request the server checks that the account is
   active and that its role and tenant still match the session. This check does
   not decide access to individual equipment records.
3. **Session.** A new login in the same browser revokes the old row and creates
   the new one in a single operation. Logout writes the revocation time. The next
   request checks that row for both the cookie and the login JWT.

## Measurements

The [first run](../evidence/drafts/identity/before.txt) covered a normal login,
a note and logout. An anonymous request did not create a note. That run did not
test two sessions.

The [session test](../tests/identity.test.mjs) checks the cookie and the login
JWT separately at each step. The values are changes in PostgreSQL from the start
of the test. Three logins end as three revoked rows.

| Step | Active | Revoked |
|---|---:|---:|
| Start | 0 | 0 |
| Login in browser A | 1 | 0 |
| Login in browser B | 2 | 0 |
| New login in browser A | 2 | 1 |
| Logout in browser A | 1 | 2 |
| Logout in browser B | 0 | 3 |

The [temporary table test](../tests/fixtures/identity-policy.cjs) runs the
compiled access check against temporary PostgreSQL tables with a fictional
member. Each step changes one condition: disabled account, changed role, changed
tenant, expired session or revoked session. The changes are rolled back.

## Code and limits

- In `application/services/api/src/auth.ts`, `activeSession` applies the session
  rules, `verifyAccessToken` checks the signature and claims, and `tokenIdentity`
  matches the account.
- Login JWTs issued before this change need a new login.
- Independent OAuth access grants are outside this test.

[Smoke run](../evidence/drafts/identity/smoke.txt) ·
[Regression run](../evidence/drafts/identity/regression.txt)
