# Project State

> **Level 1.** Current-state record, not a log. Replaced at each material transition by a human-accepted ordinary commit; prior versions stay in Git history and historical state records are never edited (EDD-28, EDD-36). Snapshot **2026-12-05, WP-CC-1′ start**. Labels: **V** verified read-only this pass · **R** reported (record named) · **U** unverified. Before acting, re-verify through `reference/AUTHORIZATION_PROCEDURES.md` §2.

| Fact                                                             | Value                                                                                                                                    | Label                                        |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| main                                                             | `4d924b52e959ded8d3e15889dcafae61a92eaade` (PR #10 merge, WP-RC-A′), base of WP-CC-1′                                                    | V (`git ls-remote`, 2026-12-05)              |
| P-1 Preview handling                                             | Executed; its verification closed                                                                                                        | R (owner and coordinator report, 2026-12-04) |
| Production alias, `production` branch, rulesets, Vercel settings | Reconfirm through `reference/AUTHORIZATION_PROCEDURES.md` §2 before acting                                                               | U                                            |
| Core foundation                                                  | Merged, not activated in production                                                                                                      | R (RCA#782)                                  |
| Browser, telemetry, Android–Core                                 | WP-RC-A′ builds them locally and synthetically; nothing provisioned or deployed                                                          | V (scope)                                    |
| Hosting                                                          | No Vercel upgrade; Hobby-hosted testing only where compliant; business workloads need Pro or another commercially permitted host (t183u) | R (DECISION_REGISTER §2c)                    |

| Work                                              | State                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| WP-GEN-1, WP-GOV-2, WP-GOV-2-IMPL (SEQ-A), DEV-D4 | CLOSED                                                                                                 |
| WP-RC-A′ (MS-A)                                   | MERGED (PR #10, 2026-12-05); not activated; the merge's automatic production-target build is unaliased |
| WP-CC-1′                                          | In progress under owner authorization (C); ready and merge need separate authorizations                |
| WP-AGENT-1 (MS-G1), WP-PILOT-1 (MS-G2)            | Proposed, not authorized                                                                               |
| WP-S1-0, WP-S1-1                                  | Held                                                                                                   |
| P0 read-only feasibility                          | Owner strategic approval OD-1; not started                                                             |
| D-D and ENV-1 provisioning                        | Scope to be drafted; not provisioned                                                                   |

**Incidents and blockers:** none known. Open decisions: `reference/OPEN_ITEMS.md`.
