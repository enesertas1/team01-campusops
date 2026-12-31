# Manual Test Log

Time, person, action, result and evidence file. Entries marked Codex are
automated runs started by the team. They do not replace a manual check by a student.

### 2026-12-29 00:13 UTC+03 | Codex | Local baseline

Compose project `campusops-team01`, Node.js 24.14.0.

- `bash tests/smoke.sh` reset the data and [16 checks passed](../evidence/baseline/smoke-after-build.txt). The configuration path was shortened to the repository root.
- The [additional tests](../evidence/baseline/regression-after-build.txt) cover 10 build and environment checks and the session test with four subtests. No test failed.
- One marked member note remained at the end. The active session count returned to zero.

### 2026-12-29 00:18-00:21 UTC+03 | Codex | Report filter (old label F01, now F15)

- A [normal search](../evidence/drafts/report-filter/baseline.txt) and [two checks](../evidence/drafts/report-filter/negative-before.txt) ran on revision `f834325`.
- API and web were rebuilt. The [smoke suite](../evidence/drafts/report-filter/smoke.txt) passed 16/16.
- [14 requests and audit rows](../evidence/drafts/report-filter/after.txt) were checked on the member's own record. The [regression output](../evidence/drafts/report-filter/regression.txt) contains no credentials.

### 2026-12-29 00:30-00:35 UTC+03 | Codex | Identity and session

- The [first run](../evidence/drafts/identity/before.txt) on `63b2e65` covered a normal member and an anonymous note.
- After the API rebuild the [smoke suite](../evidence/drafts/identity/smoke.txt) passed 16/16 and the [regression tests](../evidence/drafts/identity/regression.txt) passed 18/18.
- Two browser sessions were simulated with HTTP clients. After the final reset PostgreSQL held 0 sessions, 12 records and 1 audit row.

### 2026-12-29 00:40-00:45 UTC+03 | Codex | Record access

- The [baseline](../evidence/drafts/record-access/before.txt) ran on `5fcb3f2`.
- API, web, worker and agent-service were rebuilt and the schema was updated. The [smoke suite](../evidence/drafts/record-access/smoke.txt) passed 16/16 and the [regression tests](../evidence/drafts/record-access/regression.txt) passed 20/20.
- After the final reset PostgreSQL held 0 sessions, 12 records and 1 audit row.

### 2026-12-29 00:47-00:55 UTC+03 | Codex | Chrome and internal notes

- After the [first run](../evidence/drafts/record-ui/before.txt), API, web, worker and agent-service were rebuilt.
- The [smoke suite](../evidence/drafts/record-ui/smoke.txt) passed 16/16 and the [regression tests](../evidence/drafts/record-ui/regression.txt) passed 20/20. The [Chrome check](browser-checks.md) passed for two accounts.
- After the final reset PostgreSQL held 0 sessions, 12 records and 1 audit row.

### 2026-12-29 01:00-01:01 UTC+03 | Codex | Identity and access evidence

- Test revision `dc06366`, application revision `f729c72`. Five membership conditions and the record values after refused requests were checked.
- The [smoke suite](../tests/results/identity-access/smoke.txt) passed 16/16, the [regression tests](../tests/results/identity-access/regression.txt) 20/20 and [Chrome](../tests/results/identity-access/browser.txt) for two accounts. The [reset](../tests/results/identity-access/reset.txt) returned to 0 sessions, 12 records and 1 audit row.

### 2026-12-29 13:00-13:01 UTC+03 | Codex | Repeat run

- The same application and test code ran again. The [smoke suite](../tests/results/identity-access/repeat/smoke.txt) passed 16/16, the [regression tests](../tests/results/identity-access/repeat/regression.txt) 20/20 and [Chrome](../tests/results/identity-access/repeat/browser.txt) gave the same result.
- The [comparison](../tests/results/identity-access/comparison.txt) matched 37 observations with the earlier run.

### 2026-12-29 13:13-13:15 UTC+03 | Codex | Visibility and audit events

- Test revision `999e8ec`, application revision `f729c72`. The [smoke suite](../tests/results/identity-access/impact/smoke.txt) passed 16/16, the [regression tests](../tests/results/identity-access/impact/regression.txt) 20/20 and [Chrome](../tests/results/identity-access/impact/browser.txt) for two accounts.
- Six files and their jobs were checked in PostgreSQL for a shared, private and shared again record. The [reset](../tests/results/identity-access/impact/reset.txt) matched the first counts.

### 2026-12-29 13:18-13:21 UTC+03 | Codex | Archived before-fix logs

- An [offline check](../tests/verify-before-fix.mjs) compared six log files and the parent of three changes with Git. The [excerpts](../tests/results/identity-access/before-fix/excerpts.txt) keep the original line numbers.
- The first [custodian](../tests/results/identity-access/before-fix/owner.png) and [member](../tests/results/identity-access/before-fix/member.png) screenshots from 00:49 were archived. The old revisions were not run again.

### 2026-12-29 13:24-13:27 UTC+03 | Codex | Original ZIP run

- The [run](../tests/results/identity-access/before-fix/remeasure/README.md) used a separate project. It covered 16/16 smoke checks, two Chrome sessions of one member and three exports of a custodian's own record.
- After the reset 12 PostgreSQL values matched the start. The temporary project was stopped.

### 2026-12-30 02:31-22:38 UTC+03 | Enes Çağrı Ertaş | Before and after runs per case

Enes ran the original code (`campusops-team01-before`, port 18081) and the remediated code (`campusops-team01`, port 8080) side by side. Times are commit times, except for the screenshots.

- 02:31-02:56: F01, F02, F03 and C1. The F01 script was corrected and repeated. C1 was repeated in one session with a database readback.
- 21:09-21:19: F05, F06 and F07. The first F07 payload was invalid and was corrected before the final runs.
- 21:34: F08. The first rule failed [smoke check 10](../evidence/F08/rejected-rule-smoke.txt). The corrected rule passed 16/16.
- 21:39-21:57: F09, F12 and F15, plus raw traces for F03, F05 to F09, F12 and F15. The full test run passed 62/62.
- 22:27-22:38: portal screenshots for [F08](../evidence/F08/before/ui.png), [F09](../evidence/F09/before/ui.png) and [F15](../evidence/F15/before/ui.png) in both versions. In the original version the member moved `A-ASSET-106` to `retired` in the portal.

### 2026-12-31 from 17:20 UTC+03 | Enes Çağrı Ertaş | Remaining cases

- F13: The first fix kept the external entity code behind a setting. The code was removed and both runs were repeated. The full test run passed 102/102.
- F14: The first run after the build still used the old containers, so the positive check failed. The containers were recreated and the run was repeated. The full test run passed 114/114.
- F16: The status check also read the internal directory with a token that had every scope. The internal service now checks scopes and the worker holds only the status token. The full test run passed 119/119.
- F16 and F11, second review: a tenant admin could read jobs of the other tenant and request a recovery link for its accounts. Both are now limited to the own tenant. Both runs were saved again. The full test run passed 125/125.
- F14 and F16, third review: the preview now accepts only HTTPS and the worker signs a 60-second token for each status check. Both runs were saved again. The full test run passed 126/126.
- C3: One member session ran the URL preview and the status check on both versions. On the original code both steps succeeded and `/directory` was read. On the remediated code the preview was refused and only `/status` was read.
- C4: One record with the seeded note was summarized and then used for an action on both versions. On the original code one event reached the collector and a member retired the record. On the remediated code nothing was sent and the record did not change.
- C2: One member session set a forwarded host on a recovery request, re-requested the same URL without the cookie, and redeemed an OAuth code at a different redirect. On the original code the link host was the forwarded value, the second caller was a cache HIT with the same response, and the callback issued a token. On the remediated code the host was canonical, the second caller got only the neutral message, and the callback was refused. The trace helper now records the cache header.
- F18: The first run passed, but a refused action returned 200 and the run history was limited by tenant only. Both were corrected and the runs were repeated at 17:38. The full test run passed 109/109.
- F10: Note text was shown as HTML in the browser and the web server set no CSP. Notes now go through a DOMPurify allowlist (bold is kept) and the server sends a nonce CSP. The SBOM was regenerated for the new web dependency.
- F04: OAuth accepted any redirect_uri and scope, never verified PKCE, and let a code be redeemed under another client or redirect. All are now checked; the GraphQL introspection test moved to its own file. Both runs saved.
- F17: Summarization forwarded record data to the collector when a note asked for it, and note text reached the model unframed. The egress path was removed and note text is now isolated; the collector receives nothing. Both runs saved.
- F11: The recovery link host came from X-Forwarded-Host and the reset response was cacheable. The link is now built from the canonical origin and set no-store; the proxy skips cookie requests. Both runs saved.
- F10, second review: a new test opens a record as the custodian in a headless browser and compares the page with PostgreSQL. On the original code the positive check passed and the three negative checks failed. On the remediated code all passed. The smoke suite passed 16/16 and the full test run passed 142/142.
