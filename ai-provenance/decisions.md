# AI Decisions

| Case | AI suggestion summary | Team verification result | Decision | Evidence ref |
|---|---|---|---|---|
| Baseline | Use a separate Compose project for Team 01. | Codex ran the suite locally. Team review pending. | Applied locally | [Smoke results](../evidence/baseline/smoke-after-build.txt) |
| Build | Install from lockfiles and run the application as the node user. | Initial web build stopped with esbuild ETXTBSY. Installation scripts were disabled and the explicit build succeeded. | Modified and applied locally | [Runtime checks](../evidence/baseline/regression-after-build.txt) |
| Windows | Handle Git Bash mount conversion outside the supplied scripts. | The clean reset and 16 checks passed with the wrapper. | Applied locally | [Wrapper](../tests/smoke.sh) |
| Regression | Compare session counts and marked notes in PostgreSQL. | The run showed zero anonymous rows, one member note and a return to the initial active session count. | Applied locally | [State checks](../tests/session.test.mjs) |
| Documentation | Separate the training advisory metadata from the lockfile inventory. | Inventory test passed. Advisory review remains open. | Applied locally | [Inventory](../sbom/README.md) |
| Filter draft | Use F01 as an internal label. | The subsequently supplied scope specifies shuffled numbering. | Superseded. Keep the original test logs unchanged. | [Prompt record](prompts.md) |
| Filter draft | Retire the local expression evaluator and preserve the original fixture metadata. | Codex verified 6 accepted requests and 8 rejections against fresh PostgreSQL audit events. Team code review pending. | Applied locally | [Before](../evidence/drafts/report-filter/negative-before.txt), [after](../evidence/drafts/report-filter/after.txt) |
| Filter draft | Distinguish behavior from security impact. | Conflicting criteria explain the empty result on the member's own record. | Exclude from verified totals pending evidence. | [Case notes](../notes/report-filter.md) |
| Identity draft | Rotate the browser session on login and bind the password login JWT to that row. | Local tests checked two independent sessions and revocation. Team review pending. | Applied locally | [Results](../evidence/drafts/identity/regression.txt) |
| Identity draft | Check membership changes in temporary tables. | The compiled middleware accepted the valid account and rejected five invalid states. | Applied locally. Case numbering remains open. | [Test fixture](../tests/fixtures/identity-policy.cjs) |
| Record access | Use owner-only private records and tenant-scoped collaboration. | Local policy tests passed. The role matrix is an assumption pending team review. | Applied locally | [Policy](../notes/record-access.md) |
| Record access | Reuse the same database policy during background exports. | A newly private record appeared in the owner's stored JSON and was absent from the other member's export. | Applied locally. Case number unassigned. | [Readbacks](../evidence/drafts/record-access/regression.txt) |
| Browser session | Unmount protected views at sign-out. | Two Chrome contexts returned to login on Back and on reopening the record link. | Applied locally | [Browser log](../evidence/drafts/record-ui/browser.txt) |
| Internal notes | Require record access and staff role. Omit internal notes from preview and agent input. | A working assumption pending team review. | Applied locally, no separate case claimed. | [Checks](../notes/browser-checks.md) |
