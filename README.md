# SE 4462 Final Project — CampusOps (Team 01 · Pack A · Equipment and Room Operations)

## Team
| Name | Student ID | Ownership |
|---|---|---|
| Enes Çağrı Ertaş | 22070006028 | TBD |
| Barış Hansu | 25070006080 | TBD |
| Ege Sarp Erdem | 23070006079 | TBD |

## Run / Reset / Test
```bash
cd application
docker compose up -d --build
bash tools/reset.sh
bash tools/test.sh        # 16/16 PASS
```
Open http://127.0.0.1:8080

## Repository layout
- `application/` — CampusOps source (fixes go here)
- `evidence/F01..F18, C1..C4/` — before/after traces, DB readbacks, screenshots
- `tests/` — positive + negative regression suite
- `notes/manual-test-log.md` — timestamped observations
- `ai-provenance/` — prompts.md, decisions.md, screenshots
- `architecture/`, `sbom/`, `report/`

## Known limitations
TBD
