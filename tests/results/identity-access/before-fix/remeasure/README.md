# Original Pack A run

Team 01, 29 December 2026, 13:24-13:27 UTC+03. This run is separate from the
[archived logs](../excerpts.txt). It covers normal user actions on the original
code. Unauthorized access on the original code was measured later in
`evidence/F01/before/`, `evidence/F02/before/` and `evidence/F03/before/`.

## Environment

- [ZIP identity and content check](archive.txt). 103 files matched `original-pack`
  before and after the run.
- Compose project `campusops-team01-before` at `http://127.0.0.1:18081`, with its
  own network and database. The Docker build cache was used.
- The [Bash helper](../../../../pack-a-wrapper.sh) converts Git Bash paths and
  uses a separate seeder image tag. It does not change the supplied scripts.

## Observations

| Step | Result |
|---|---|
| 13:24, start | After the [reset](resets.txt) the [smoke suite](smoke.txt) passed 16/16. It ran with `--no-reset` so that the first counts could be read. |
| Persistent state | A [read-only query](../../../../before-fix-state.sql) produced [three counts](postgres.json): before the suite, after it and after the final reset. All 12 values matched between start and end. |
| 13:25, one member | The [browser check](../../../../browser/pack-a-baseline.mjs) opened `A-ASSET-101` in two sessions. The [log](browser.txt) and [screenshot](browser.png) show that the note remained. One of the two visible notes is seed data. |
| 13:26, record owner | The [owner test](../../../../pack-a-owner-baseline.mjs) followed one new record. It appeared once in each of [three exports](owner.txt). |
| 13:27, end | After the third reset the temporary containers and network were removed. |

## Limit

Both Chrome sessions were valid and independent. Closing one did not affect the
other. This run did not reuse a closed session and did not access another user's
data.

## Order of steps

Run from the `application` folder of the extracted ZIP with
`COMPOSE_PROJECT_NAME=campusops-team01-before` and `CAMPUSOPS_PORT=18081`.

1. `docker compose up -d --build --wait --pull never`, then `pack-a-wrapper.sh reset`.
2. First SQL count, `pack-a-wrapper.sh smoke`, second SQL count.
3. `pack-a-wrapper.sh reset`, then `browser/pack-a-baseline.mjs` with a screenshot path.
4. `pack-a-owner-baseline.mjs`, `pack-a-wrapper.sh reset`, last SQL count.
5. `docker compose -p campusops-team01-before down`.

Personal paths in the logs were shortened to the repository root.
