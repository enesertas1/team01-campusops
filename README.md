# SE 4462 Final Project — CampusOps (Team 01 · Pack A · Equipment and Room Operations)

## Team
| Name | Student ID | Main contributions |
|---|---|---|
| Enes Çağrı Ertaş | 22070006028 | Fixes for F08, F10 (sanitizer and CSP), F16, the F09 database constraint and the F12 download headers. Completed the fixes for F04, F11, F13, F14, F17 and F18. Before and after evidence, regression tests and reports for the cases and C1–C4. |
| Ege Sarp Erdem | 23070006079 | Fixes for F01, F02, F03, F05, F06, F07, F09, F12 and F15: record access policy, session binding, atomic reservation and structured report filter. Non-root images with locked packages, component inventory, trust-boundary diagram and the baseline checks. |
| Barış Hansu | 25070006080 | Source review and first fixes for F04, F10, F11, F13, F14, F17 and F18. Extra hardening for GraphQL introspection and repeated reservations. First live runs of these checks and corrections to the regression tests. |


## Run locally

Use Docker Desktop, Node.js 22+, Chrome or Edge, and Bash (Git Bash on Windows). The F10 test opens the portal in the browser. Run these
commands from the repository root. Use the same Compose project name in every
terminal to keep this stack separate from other projects.

```bash
export COMPOSE_PROJECT_NAME=campusops-team01
cd application
docker compose up -d --build --wait
cd ..
bash tests/smoke.sh
node --test --test-reporter=spec --test-concurrency=1 tests/*.test.mjs
# Save the required traces and database readbacks before this last step.
bash tests/smoke.sh --reset-only
```

Open [CampusOps](http://127.0.0.1:8080). If port 8080 is busy, export
`CAMPUSOPS_PORT=8081` before startup and use that port in the browser.

**The smoke suite resets the project's test data.** Save evidence first.
`tests/smoke.sh` calls the original `application/tools/test.sh`, which already
runs the reset step. The wrapper handles Git Bash path conversion for Docker.
The additional tests require a quiet local stack. They create a test record,
notes, reservations, exports and audit events. After capturing the evidence, the final command calls the supplied
`tools/reset.sh` to restore the seeded state. To stop the stack, run
`docker compose -f application/compose.yaml stop` in the same shell.

## Verified baseline

- [Smoke suite](evidence/baseline/smoke-after-build.txt) passed all 16 checks.
- [Regression output](evidence/baseline/regression-after-build.txt) covers the build,
  service users, local port binding, sessions and note persistence. Node counts
  the parent session test along with its four subtests.
- [Trust boundaries](architecture/trust-boundaries.pdf) and [control coverage](architecture/security-controls.md)
- [Dependency inventory and review status](sbom/README.md)

## Repository layout
- `application/` — CampusOps source (fixes go here)
- `evidence/F01..F18, C1..C4/` — before/after traces, DB readbacks, screenshots
- `tests/` — positive + negative regression suite
- `notes/manual-test-log.md` — timestamped observations
- `ai-provenance/` — prompts.md, decisions.md, screenshots
- `architecture/`, `sbom/`, `report/`

## Pack A case register

The first identity and access runs are kept in an [archive](tests/results/identity-access/README.md).
Run `node tests/compare-identity-evidence.mjs` to compare them offline.

The archived logs retain their original revision labels. Use the
[revision map](tests/review-revisions.json) to locate the corresponding commits
on this branch. With full Git history, run `node tests/verify-before-fix.mjs`
to reproduce the cited excerpts.

The [case register](notes/case-register.md) lists the status of all 18 cases and
four scenarios. Finished cases have a section in `report/cases/`, evidence in
`evidence/Fxx/` and a test in `tests/`. The table below links the earlier drafts
that these cases were built on.

| Draft | Scope | Continued in | Evidence |
|---|---|---|---|
| [Identity controls](notes/identity.md) | Password login, account checks, session renewal and logout | F03, F05 | [Before](evidence/drafts/identity/before.txt), [after](evidence/drafts/identity/regression.txt), [tests](tests/identity.test.mjs) |
| [Record access](notes/record-access.md) | Ownership, visibility, roles and tenant boundaries | F01, F02, F06, F08, F12 | [Baseline](evidence/drafts/record-access/before.txt), [results](evidence/drafts/record-access/regression.txt), [tests](tests/record-access.test.mjs) |
| [Report filter](notes/report-filter.md) | Report filter expression policy | F15 | [Before](evidence/drafts/report-filter/negative-before.txt), [after](evidence/drafts/report-filter/after.txt), [regression](tests/report-filter.test.mjs) |

For a focused identity run use `node --test --test-concurrency=1 tests/session.test.mjs tests/identity.test.mjs`.
Sign in again after upgrading the API. Password login tokens issued before
the session binding change no longer resolve to an active login.

For record access, use `node --test tests/record-access.test.mjs` after the
smoke step. On an existing database volume the reset step applies the new SQL
functions in `application/db/schema.sql` before the application tests run.

For the optional [Chrome check](notes/browser-checks.md), use a locally installed
Chrome and Playwright 1.62.1. If Playwright is unavailable, install it with
`npm install --prefix tests/browser --no-save --package-lock=false --ignore-scripts playwright@1.62.1`.
Run `node tests/browser/record-ui.mjs` before the final reset. An optional first
argument names a directory for two screenshots. Use a fresh directory to preserve
earlier runs. This check adds one internal note to a seeded shared record.

Run `node --test tests/report-filter.test.mjs` against the current local stack for the
focused check. Leave `REPORT_FILTER_CONTRACT` unset. Its `starter` option exists only to
replay the pre-change contract against a local stack built from `9ebe94a`
(archived as `f834325`).
Each run creates audit records. Keep the stack idle while testing.

## Known limitations

- The Docker network does not block outbound connections. The URL preview is limited in the application (F14).
- Session, OAuth and workload secrets have local default values in `application/compose.yaml`. They are for this local stack only.
- The recovery form sends no email, so the neutral answer delivers no link (F11).
- No external advisory scan was run on the npm packages.

## Remaining work

All 18 cases (F01-F18) and all four scenarios (C1-C4) are verified. Ownership of
the cases, the final report (`report/SE4462_Final_Team01.pdf`), the trust-boundary
diagram and the submission package remain open.
