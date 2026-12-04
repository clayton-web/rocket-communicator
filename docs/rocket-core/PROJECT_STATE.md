# Project State

> **Level 1.** Current-state record, not a log. Replaced at each material transition by a human-accepted ordinary commit; prior versions stay in Git history and historical state records are never edited (EDD-28, EDD-36). Snapshot **2026-12-04, about 04:25 PT**. Labels: **V** verified read-only this pass · **R** reported (record named) · **U** unverified. Before acting, re-verify through `reference/AUTHORIZATION_PROCEDURES.md` §2.

| Fact                                  | Value                                                                                                   | Label                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| main                                  | `d2c7f6db17b8352b99e7cb6c98d7accbabb982cc` (PR #8 merge)                                                | V (`git ls-remote`, Phase G)                                                 |
| `production`                          | `c6a5a07`                                                                                               | V (`git ls-remote`, Phase G)                                                 |
| Post-merge CI on main                 | All four required checks SUCCESS                                                                        | R (Phase D read, 02:32 PT)                                                   |
| Rulesets, alias, Vercel settings, WAF | Unchanged: bypass lists EMPTY; alias → `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`; Auto-assign Disabled; WAF v2 | R (`WPGEN1_POST_MERGE_CLOSURE.md`, owner read 09:16–09:17Z = 02:16–02:17 PT) |
| Core foundation                       | Merged, not activated in production                                                                     | R (RCA#782)                                                                  |
| Browser, telemetry, Android–Core      | Nothing built, provisioned or authorized                                                                | V (scope)                                                                    |
| Decisions harness                     | Green at `d2c7f6d`; its own unit suite has 3 known failures                                             | V                                                                            |

| Work                           | State                                                                                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| WP-GEN-1                       | CLOSED                                                                                                                                              |
| DEV-D4                         | CLOSED (EDD-23)                                                                                                                                     |
| WP-GOV-2                       | Read-only. Transition design and effective text accepted by the director (t166u); operational after owner authorization and the WP-GOV-2-IMPL merge |
| WP-S1-0, WP-S1-1               | Held (t5u §16). WP-S1-0 option B accepted in principle                                                                                              |
| P0 read-only feasibility       | Owner strategic approval OD-1 (t166u); not started                                                                                                  |
| WP-RC-A (milestone A); WP-CC-1 | Proposed, not authorized                                                                                                                            |
| P-1 Preview handling           | Selected (OD-5′); not executed; needs row 8 authorization                                                                                           |

**Incidents and blockers:** none known. Open decisions: `reference/OPEN_ITEMS.md`.
