# AI Decisions

| Case | AI suggestion summary | Team verification result | Decision | Evidence ref |
|---|---|---|---|---|
| Baseline | Use a separate Compose project for Team 01. | Codex ran the suite locally. Team review pending. | Applied locally | [Smoke results](../evidence/baseline/smoke-after-build.txt) |
| Build | Install from lockfiles and run the application as the node user. | Initial web build stopped with esbuild ETXTBSY. Installation scripts were disabled and the explicit build succeeded. | Modified and applied locally | [Runtime checks](../evidence/baseline/regression-after-build.txt) |
| Windows | Handle Git Bash mount conversion outside the supplied scripts. | The clean reset and 16 checks passed with the wrapper. | Applied locally | [Wrapper](../tests/smoke.sh) |
| Regression | Compare session counts and marked notes in PostgreSQL. | The run showed zero anonymous rows, one member note and a return to the initial active session count. | Applied locally | [State checks](../tests/session.test.mjs) |
| Documentation | Separate the training advisory metadata from the lockfile inventory. | Inventory test passed. Advisory review remains open. | Applied locally | [Inventory](../sbom/README.md) |
| F01 | Use team numbering and assign the filter review to F01. | Team member confirmed the assignment. | Accepted | [Prompt record](prompts.md) |
| F01 | Retire the local expression evaluator and preserve the original fixture metadata. | Codex verified 6 accepted requests and 8 rejections against fresh PostgreSQL audit events. Team code review pending. | Applied locally | [Before](../evidence/F01/negative-before.txt), [after](../evidence/F01/after.txt) |
| F01 | Distinguish behavior from security impact. | Conflicting criteria explain the empty result on the member's own record. | Keep the security finding open | [Case notes](../report/F01.md) |
