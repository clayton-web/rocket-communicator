# WP-S1-0 and WP-GOV-2: reconciliation note

**Draft. Proposal only (Q-14, PSS-7).**

- RCA#905 §6: "Do not initiate WP-S1-0 repository changes after WP-GEN-1 closure until its scope has been reconciled with WP-GOV-2 and separately approved."
- t3u §20: WP-S1-0 and WP-S1-1 "remain held pending reconciliation and approval of the revised development plan."
- Nothing in RCA#820 §4 changes until the director approves this reconciliation. WP-GEN-1 is now closed and main `d2c7f6d` is verified (PROJECT_STATE).

## Overlap, file by file (the seven files in RCA#820 §4)

| #   | File                                                                                        | WP-S1-0 intent                       | WP-GOV-2 interest                                                | Proposed owner                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `STAGE1_ANDROID_COORDINATOR_SCOPE.md`                                                       | Record D-A…K9 and fix stale passages | ARCHITECTURE_GUIDE §4 lists the stale passages                   | WP-S1-0                                                                                                                               |
| 2   | `STAGE1_APPROVAL_ENDPOINT_COMPATIBILITY_ASSESSMENT.md`                                      | Status and route shape               | Reference only                                                   | WP-S1-0                                                                                                                               |
| 3   | `rulings/README.md`                                                                         | Two index rows                       | The "byte for byte" claims (Q-11)                                | WP-S1-0 adds the rows. README corrections only under separate authorization                                                           |
| 4   | `rulings/STAGE1_PLAN_ACCEPTANCE_RULING_VERBATIM.md` (t136u = RCA#797, **inferred** mapping) | Verbatim                             | `RCA_CITATION_MAP.md` gives the extract and its hash             | WP-S1-0 (K7). Confirm the turn ID first                                                                                               |
| 5   | `.prettierignore`                                                                           | Two exact-file entries (K1, K8)      | None                                                             | WP-S1-0                                                                                                                               |
| 6   | `OPEN-DECISIONS.md`                                                                         | Update the open items                | Direct overlap with `OPEN_QUESTIONS.md` and DECISION_REGISTER §7 | Proposed: WP-GOV-2 (retire or redirect). Removing it from WP-S1-0 **narrows a director-ruled scope**, so it needs director acceptance |
| 7   | `rulings/STAGE1_ROADMAP_ADDENDUM_RULING_VERBATIM.md` (t137u = RCA#813, **inferred**)        | Verbatim                             | As file 4                                                        | WP-S1-0                                                                                                                               |

Outside both scopes, so WP-GOV-2 implementation would own them: the `docs/rocket-core/README.md` phase table and its claims, and `docs/DEPLOYMENT.md` (`b86d437`).

## Options

- **A.** WP-S1-0 goes first with six files, pinned to `d2c7f6d`. This satisfies start-gate condition 2 sooner.
  - Under t3u, Stage 1 scope documents may need further change once PSS-7 is ruled, so A risks a second pass over files 1 and 2.
- **B.** Fold WP-S1-0 into the WP-GOV-2 implementation as one docs PR, after PSS acceptance (Q-28). This matches `strategy/STAGE1_RECONCILIATION.md` §1: "Deferrable, re-scoped". There is one pass and fewer authorizations, and it waits for acceptance. _Recommended under t3u._
- **C.** Keep seven files. WP-S1-0 updates `OPEN-DECISIONS.md`, and WP-GOV-2 retires it later.

**Under every option:**

- Verbatim files come from the transcript (K7).
- Under any option, the verbatim files for RCA#797 and RCA#813 (files 4 and 7), or another durable in-repo home for them, land in the first authorized docs PR. The D-C and D-B proof obligations depend on them.
- Historical files stay unchanged.
- The per-file restrictions stay.
- The WP limits are 1 branch, 1 commit, 1 ordinary non-force push and 1 draft PR, unless amended.
- The WP needs its own owner authorization and its own merge authorization.
