# AI Decisions

| Case | AI suggestion summary | Team verification result | Decision | Evidence ref |
|---|---|---|---|---|
| Baseline | Use a separate Compose project for Team 01. | Codex ran the suite locally. Team review pending. | Applied locally | [Smoke results](../evidence/baseline/smoke-after-build.txt) |
| Build | Install from lockfiles and run the application as the node user. | Initial web build stopped with esbuild ETXTBSY. Installation scripts were disabled and the explicit build succeeded. | Modified and applied locally | [Runtime checks](../evidence/baseline/regression-after-build.txt) |
| Windows | Handle Git Bash mount conversion outside the supplied scripts. | The clean reset and 16 checks passed with the wrapper. | Applied locally | [Wrapper](../tests/smoke.sh) |
| Regression | Compare session counts and marked notes in PostgreSQL. | The run showed zero anonymous rows, one member note and a return to the initial active session count. | Applied locally | [State checks](../tests/session.test.mjs) |
| Documentation | Separate the training advisory metadata from the lockfile inventory. | Inventory test passed. Advisory review remains open. | Applied locally | [Inventory](../sbom/README.md) |
