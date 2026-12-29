# SE 4462 Final Project — CampusOps (Team 01 · Pack A · Equipment and Room Operations)

## Team
| Name | Student ID | Ownership |
|---|---|---|
| Enes Çağrı Ertaş | 22070006028 | TBD |
| Barış Hansu | 25070006080 | TBD |
| Ege Sarp Erdem | 23070006079 | TBD |

## Run locally

Use Docker Desktop, Node.js 20+ and Bash (Git Bash on Windows). Run these
commands from the repository root. Use the same Compose project name in every
terminal to keep this stack separate from other projects.

```bash
export COMPOSE_PROJECT_NAME=campusops-team01
cd application
docker compose up -d --build --wait
cd ..
bash tests/smoke.sh
node --test --test-reporter=spec --test-concurrency=1 tests/build.test.mjs tests/session.test.mjs tests/report-filter.test.mjs tests/identity.test.mjs tests/record-access.test.mjs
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

The [identity and access draft](report/identity-access.pdf) has an
[editable version](report/identity-access.md) and a [test evidence index](tests/results/identity-access/README.md).
Run `node tests/compare-identity-evidence.mjs` to compare archived observations offline.
The draft distinguishes observed behavior from unverified historical impact.

The archived logs retain their original revision labels. Use the
[revision map](tests/review-revisions.json) to locate the corresponding commits
on this branch. With full Git history, run `node tests/verify-before-fix.mjs`
to reproduce the cited excerpts. The review branch keeps the original
`ai-provenance/prompts.md` template and the [decision log](ai-provenance/decisions.md).

The [team tracker](notes/case-register.md) covers seven boundaries, 18 cases
and four multi-step scenarios. Pack-specific case numbers are shuffled.
Keep unassigned material in `evidence/drafts/` until the mapping is established.
The original report filter logs used F01 as a working label only.

| Case | Scope | Local result | Evidence |
|---|---|---|---|
| [Identity controls](notes/identity.md) | Password login, account checks, session renewal and logout | Verified on a local member account and temporary database fixtures. Case mapping pending. | [Before](evidence/drafts/identity/before.txt), [after](evidence/drafts/identity/regression.txt), [tests](tests/identity.test.mjs) |
| [Record access](notes/record-access.md) | Ownership, visibility, roles and tenant boundaries | Local policy and shared-to-private test passed. Case mapping pending. | [Baseline](evidence/drafts/record-access/before.txt), [results](evidence/drafts/record-access/regression.txt), [tests](tests/record-access.test.mjs) |
| [Unassigned draft](notes/report-filter.md) | Report filter expression policy | Filter change verified. Security impact unconfirmed. | [Before](evidence/drafts/report-filter/negative-before.txt), [after](evidence/drafts/report-filter/after.txt), [regression](tests/report-filter.test.mjs) |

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

## Remaining work

F01 through F18 and C1 through C4
still need individual evidence, regression coverage and report entries.
Team ownership, the final report and submission packaging remain open.
