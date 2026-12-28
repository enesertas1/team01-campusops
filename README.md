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
node --test --test-reporter=spec --test-concurrency=1 tests/build.test.mjs tests/session.test.mjs
```

Open [CampusOps](http://127.0.0.1:8080). If port 8080 is busy, export
`CAMPUSOPS_PORT=8081` before startup and use that port in the browser.

**The smoke suite resets the project's test data.** Save evidence first.
`tests/smoke.sh` calls the original `application/tools/test.sh`, which already
runs the reset step. The wrapper handles Git Bash path conversion for Docker.
The additional tests require a quiet local stack. They leave one marked note on
a seeded member's record and sign out the test session. To stop the stack, run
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

## Remaining work

The baseline establishes a starting point. F01 through F18 and C1 through C4
still need individual evidence, regression coverage and report entries.
Team ownership, the final report and submission packaging remain open.
