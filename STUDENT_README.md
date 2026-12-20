# SE 4462 Final Project — CampusOps (Team 01 · Pack A)

**Domain:** Equipment and Room Operations (`equipment`)  
**Scope:** 18 training cases (`F01–F18`) + 4 multi-step scenarios (`C1–C4`)  
**Release Date:** Wednesday, 16 December 2026 (Week 13)  
**Submission Deadline:** **Wednesday, 6 January 2027 (23:59)** via Moodle  
**Submission Archive:** `SE4462_Final_Team01.zip`

---

## 1. Prerequisites
- Docker Desktop (Mac / Windows / Linux) with `docker compose` (or `docker-compose`)
- Node.js v20+ (only required for `bash tools/test.sh` and your automated tests under `tests/`)

## 2. Quick Start (4 Commands)

```bash
cd application
docker compose up -d --build
bash tools/reset.sh
bash tools/test.sh
```

Open in browser: **http://127.0.0.1:8080**

*(If port `8080` is in use, prefix commands with `CAMPUSOPS_PORT=8081`. If using Burp Suite Community, prefer `127.0.0.1:8080` over `localhost:8080`.)*

## 3. Seeded Local Accounts (Passwords are in `application/pack.student.json`)

| Email | Role | Tenant |
|---|---|---|
| `member.t1@equipment.campusops.local` | `member` (member) | `A-EQ-T1` |
| `custodian.t1@equipment.campusops.local` | `operator` (custodian) | `A-EQ-T1` |
| `admin.t1@equipment.campusops.local` | `admin` (administrator) | `A-EQ-T1` |
| `member.t2@equipment.campusops.local` | `member` (member) | `A-EQ-T2` |
| `custodian.t2@equipment.campusops.local` | `operator` (custodian) | `A-EQ-T2` |

## 4. Authorized Local Scope & Rules
- Test **only** your own local Docker Compose stack (`http://127.0.0.1:8080`).
- Never test university infrastructure, external hosts, or another team's pack.
- All services (including local mock LLM and agent services) run inside Docker with **zero paid API keys**.
- Falsify every candidate issue at runtime and confirm impact via **authoritative state readback** (PostgreSQL rows, artifacts, audit logs, or rendered DOM — never an HTTP status code or text reply alone).
- After patching source code under `application/services/`, rebuild changed containers (`docker compose up -d --build <service>`), verify `bash tools/test.sh` stays **16/16 PASS**, and run `bash tools/reset.sh` before clean-room verification.

## 5. Required Submission Layout (`SE4462_Final_Team01.zip`)

```text
SE4462_Final_Team01/
├── README.md
├── report/SE4462_Final_Team01.pdf
├── application/          # remediated source + compose.yaml + pack.student.json (NO node_modules/dist/.git)
├── evidence/             # F01..F18/ and C1..C4/ (before/after traces + DB/artifact readbacks)
├── tests/                # positive & negative automated regression suite
├── ai-provenance/        # prompts.md, decisions.md, legible screenshots
├── architecture/         # trust-boundaries.pdf, security-controls.md
└── sbom/                 # updated component inventory / SBOM
```
