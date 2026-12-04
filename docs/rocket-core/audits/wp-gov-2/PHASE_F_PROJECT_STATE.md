# Project State (snapshot)

> **DRAFT (WP-GOV-2 Phase D).** Tier 6. These are observations, not authority. The file is overwritten in place and never kept as a log. Snapshot: **2026-12-04 03:33 PT**.
> Labels: **V** = verified read-only this pass. **R** = reported, with the record named. **I** = inferred. **U** = unverified.
> Before acting, re-verify through GOVERNANCE §5.1. Soft cap: about 800 tokens. The file holds open items plus the latest closure per workstream.

## Repository and production

| Fact                                     | Value                                                                                                  | Label                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| main (`clayton-web/rocket-communicator`) | `d2c7f6db17b8352b99e7cb6c98d7accbabb982cc` (PR #8 merge, 02:08 PT).                                    | V (`git ls-remote`, GitHub commit API, 02:31 PT)                |
| Post-merge CI                            | Run 47303743904: all four required checks SUCCESS, app 15368, attempt 1                                | V (check-runs API, 02:32 PT)                                    |
| `production` branch                      | `c6a5a07`                                                                                              | V (`ls-remote`)                                                 |
| Rulesets                                 | 28723258 and 28522230 unchanged, bypass lists EMPTY, no third ruleset                                  | R (owner Mac read 09:16–09:17Z, `WPGEN1_POST_MERGE_CLOSURE.md`) |
| Public alias                             | `rocket-communicator-web.vercel.app` → `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE` (`c6a5a07`)                  | R (same record)                                                 |
| PR #8 production-target deployment       | `dpl_HADMKV9Dhbr5HHvLMs71ezEWB5pG`: READY, not aliased                                                 | R (same record)                                                 |
| Vercel settings                          | Production Branch `main`, Auto-assign Disabled, Ignored Build Step Automatic, Skip deployments Enabled | R (owner read)                                                  |
| WAF and probes                           | v2 with both deny rules. `/` 200, internal routes 403                                                  | R (same record)                                                 |
| PM identifiers                           | `PHASE0C-DEPLOYMENT-CONTAINMENT.md` §4.1                                                               | R (dated record)                                                |
| Core foundation                          | Merged. Not activated in production                                                                    | R (RCA#782)                                                     |

## Work and gates

| Item                             | State                                                                                                                                            | Label                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| WP-GEN-1                         | **CLOSED**. All closure checks verified                                                                                                          | R (closure record; owner t3u §20; director t160u as reported by the coordinator). Main and CI: V |
| DEV-D4                           | Both bypass lists EMPTY (owner API 08:03Z, owner UI 09:16Z). Director confirmation of closure is not seen `[Q-10]`                               | R                                                                                                |
| WP-S1-0, WP-S1-1                 | Held (RCA#905 §6; t3u §20)                                                                                                                       | R                                                                                                |
| WP-GOV-2                         | Two audit rounds, Phase E and final corrections done; acceptance package assembled (`phase-f/`), not sent                                        | V                                                                                                |
| Browser, telemetry, connectivity | Nothing built, provisioned or authorized                                                                                                         | V (scope)                                                                                        |
| Harness                          | `docs:decisions:verify` green at `d2c7f6d`. Its own unit-test suite: 3 of 71 fail (expects D181; register has D182); independent of this package | V                                                                                                |

## Active incidents and blockers

None known.
