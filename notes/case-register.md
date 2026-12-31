# Team 01, Pack A: Case Register

## Cases

Pack-specific case numbers are shuffled. Earlier report filter logs under
`evidence/drafts/` use "F01" as an old working label. That work is now F15.
"Verified" means before and after evidence, a regression test and a report
section exist.

| Case | Domain | Surface | Status |
|---|---|---|---|
| F01 | Identity, access, session | Record detail | Verified |
| F02 | Identity, access, session | Record export | Verified |
| F03 | Identity, access, session | Session and logout | Verified |
| F04 | API and query layer | OAuth login | Fix incomplete, evidence pending |
| F05 | API and query layer | JWT verification | Verified |
| F06 | API and query layer | GraphQL permissions | Verified |
| F07 | API and query layer | Record list filter | Verified |
| F08 | Workflow and concurrency | State transition | Verified |
| F09 | Workflow and concurrency | Quota reservation | Verified |
| F10 | Client and HTTP | Note rendering and CSP | Fix incomplete, evidence pending |
| F11 | Client and HTTP | Recovery link host and cache | Fix incomplete, evidence pending |
| F12 | Files, XML, fetch | Artifact download path | Verified |
| F13 | Files, XML, fetch | XML import | Fixed in code, evidence pending |
| F14 | Files, XML, fetch | URL preview fetch | Fix incomplete, evidence pending |
| F15 | Components and workload | Report filter component | Verified |
| F16 | Components and workload | Internal service token | Open |
| F17 | AI assistant | Summarize | Fix incomplete, evidence pending |
| F18 | AI assistant | Execute | Fixed in code, evidence pending |

## Scenarios

| Scenario | Linked cases | Status |
|---|---|---|
| C1 Record read to export | F01, F02 | [Verified](../report/cases/C1.md) |
| C2 Host and cache to OAuth callback | F04, F11 | Open |
| C3 URL preview to internal service | F14, F16 | Open |
| C4 Untrusted note to agent action | F17, F18 | Open |

## Checklist for each case

- [ ] Baseline: save the normal behavior on both versions.
- [ ] Negative test: change one condition and run it on both versions.
- [ ] State readback: PostgreSQL row, artifact, log or DOM. An HTTP status alone is not proof. Check that the test fails on the original code because of the defect.
- [ ] Raw trace: `bash tests/collect-traces.sh before|after Fxx`.
- [ ] Portal screenshot before and after, when the case is visible in the browser.
- [ ] Root cause with file and line in `original-pack`.
- [ ] Fix, rebuild the changed service and run `bash tests/smoke.sh` (16/16).
- [ ] Positive and negative test in `tests/Fxx-*.test.mjs`.
- [ ] Report section in `report/cases/Fxx.md` and entries in `ai-provenance/`.
- [ ] No password, cookie or token in the evidence.
