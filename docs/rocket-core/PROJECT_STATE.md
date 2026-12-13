# Project State

> **Level 1.** Responsibility: current decisions and blockers. Replaced at each material transition by a human-accepted ordinary commit; prior versions stay in Git history and historical state records are never edited (EDD-28, EDD-36). Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). Before acting, re-verify through `reference/AUTHORIZATION_PROCEDURES.md` §2.

## Decisions

- WP-AGENT-1 S1, the local mocked loop, merged in PR #13 on 2026-12-07 (`e6cc692`). The merge does not authorize hosted execution. `CORE_ENABLED` stays unset until a separate authorization.
- Owner direction 2026-12-09 (EDD-55; PRODUCT_ROADMAP §2): launch-baseline steps 1–4 are authorized and local at $0 (real Chrome in the S2 sandbox, a computer-use model adapter, Android owner authorization, Postgres action history). That direction did not authorize Steps 5–7. This line is not hosted-execution approval, does not set `CORE_ENABLED`, and is not live-model spending approval.
- Owner signature of the Steps 5–7 Final Authorization Package §1 (Clayton Beckler, Thursday Dec 10, 2026, 9:00 AM PT, message t89u, words "I sign"; Director ruling t88u, Dec 10, 2026, 1:20 AM PT, accepted the package). Recorded in DECISION_REGISTER §2c. §1.10 items remain separately authorized. This line does not set `CORE_ENABLED`, does not change any billing arrangement, and does not authorize the §1.10 items.
- Owner decisions 2026-12-11 are EDD-57–EDD-66 (DECISION_REGISTER §2d). They do not authorize installing Lima, provisioning Postgres, deleting the Docker worker, or changing CI.
- WP-GEN-1, WP-GOV-2, WP-GOV-2-IMPL (SEQ-A), DEV-D4, WP-RC-A′ (PR #10), and WP-CC-1′ (PR #11, `e7496600`) are closed. Closure is not activation.
- WP-CC-2 and WP-PILOT-1 are not authorized.
- WP-S1-0 and WP-S1-1 remain held.
- P0 read-only feasibility has owner strategic approval OD-1 and has not started.
- D-D and ENV-1 are not provisioned.
- Hosting: no Vercel upgrade. Hobby-hosted testing only where compliant. Business workloads need Vercel Pro or another commercially permitted host (t183u; DECISION_REGISTER §2c).

## Blockers

- None known beyond the open items in `reference/OPEN_ITEMS.md`.
- Production alias, the `production` branch, rulesets, and Vercel settings are not verified in this record. Re-verify before any production, containment, or hosted-execution action.
