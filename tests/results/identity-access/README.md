# Archived identity and access runs

Team 01, Pack A, 29 December 2026. These are early runs of the remediated code
and the first baselines. The final before and after evidence is in
`evidence/F01/`, `evidence/F02/`, `evidence/F03/` and `evidence/F05/`, with the
[case register](../../../notes/case-register.md) as the index.

Compose project `campusops-team01`. Application revision `f729c72`, test
revisions `dc06366` and `999e8ec`.

## Runs

| Run | Files | Result |
|---|---|---|
| First run, 01:00 | [smoke](smoke.txt), [regression](regression.txt), [Chrome](browser.txt), [custodian](owner.png), [member](member.png), [reset](reset.txt) | 16/16 and 20/20 passed |
| Repeat, 13:00 | [smoke](repeat/smoke.txt), [regression](repeat/regression.txt), [Chrome](repeat/browser.txt), [reset](repeat/reset.txt) | 16/16 and 20/20 passed, 37 observations matched the first run |
| Visibility and audit events, 13:13 | [smoke](impact/smoke.txt), [regression](impact/regression.txt), [Chrome](impact/browser.txt), [custodian](impact/owner.png), [member](impact/member.png), [reset](impact/reset.txt) | 16/16 and 20/20 passed |
| Original ZIP, 13:24 | [Separate index](before-fix/remeasure/README.md) | 16/16 passed, normal user actions only |

In the 13:13 run six exports show the same record while shared, private and
shared again. The member's exports contained it 1, 0 and 1 times. The owner's
contained it 1, 1 and 1 times ([lines 51-66](impact/regression.txt#L51-L66)).

## Before-fix archive

The [excerpts](before-fix/excerpts.txt) come from logs that were saved before
each change. They cover normal actions, such as a member's note and logout. They
do not show unauthorized access. The later side-by-side runs in `evidence/Fxx/`
measure that effect on the original code.

[Pack review](pack-review.md) records which files came with the supplied ZIP.

## Offline checks

- `node tests/compare-identity-evidence.mjs` compares the archived observations.
  It does not run the application. The saved output is [here](comparison.txt).
- `node tests/verify-before-fix.mjs` compares the excerpts with Git. It needs the
  full Git history, which the submission ZIP does not contain.
