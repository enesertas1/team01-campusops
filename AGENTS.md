# AGENTS.md — SE 4462 Final Project Evidence Discipline (Team 01 · Pack A)

## Strict Evidence Rules
1. Every technical claim in `report/` MUST cite an exact verified file path under `evidence/Fxx/`, `evidence/Cx/`, or `tests/`.
2. Never invent HTTP traces, database query outputs, or verification outcomes. If proof is missing, write `[EVIDENCE NEEDED]`.
3. Never rely on HTTP status codes (200/202/403) or narrative text replies alone whenever PostgreSQL tables (`domain_records`, `async_jobs`, `artifacts`, `sessions`, `agent_runs`, `audit_logs`) hold authoritative state.
4. Before adding any candidate finding to the report, verify reachability at runtime and confirm real impact (reject unreachable code, inactive credentials, safe wrappers, and cosmetic responses).
5. After every code remediation under `application/`, rebuild the changed container and confirm `bash tools/test.sh` remains **16/16 PASS** alongside your positive and negative regression tests.
6. Log every meaningful AI prompt and accepted/modified/rejected suggestion in `ai-provenance/prompts.md` and `ai-provenance/decisions.md`.
