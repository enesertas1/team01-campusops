# Pack A source review

Team 01, 29 December 2026.

The integrity check of `SE4462_CampusOps_Team01_PackA (1).zip` passed. All 103
files matched the tag `original-pack` (`d72c8fc`) and the `main` branch of that
day (`afc9118`) byte for byte. Only the team's `README.md` differed between the
two revisions.

| Source | Content |
|---|---|
| [STUDENT_README.md](../../../STUDENT_README.md) | 18 cases, 4 scenarios, local scope, proof of impact and submission folders |
| [report-template.md](../../../report-template.md) | Example row for F01 and empty evidence fields for each finding |
| [AGENTS.md](../../../AGENTS.md) | Rules for evidence, tests and AI decision records |
| [Pack definition](../../../application/pack.student.json) | Roles, seed records, tags and routes. It has no field that maps case numbers to topics. |

The supplied documents do not map a case number to a specific topic. The team
therefore numbers the cases in its [register](../../../notes/case-register.md).

## First test log

The [first log](../../../evidence/baseline/test-before-fixes.txt) belongs to
`original-pack`. The reset step was skipped in that run. A
[comparison](comparison.txt#L54) without timings matches all 16 checks with the
later [smoke run](smoke.txt). It shows that the basic features worked in both
versions. It does not measure a security effect.
