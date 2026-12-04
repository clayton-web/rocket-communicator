# Active Development Plan

> **Level 2 (load to plan or sequence work, at a WP transition or a handover).** WP-GOV-2 Phase G draft, pinned to `d2c7f6d`; t5u rulings coordinator-recorded (EDD-n), not yet repository-effective. Sequencing only; it authorizes nothing. Authorization: GOVERNANCE_AND_SECURITY §5. Facts and gate states: PROJECT_STATE. Estimates and their assumptions: Phase G resolution package §7 (moves to `strategy/FIRST_MILESTONE_AND_ESTIMATES.md` at implementation).

## 1. Work packages

| WP                               | State                                                                            | Next step                                                                                                          | Needs                                                                                                                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WP-GEN-1                         | CLOSED                                                                           | —                                                                                                                  | —                                                                                                                                                                                                                                  |
| WP-GOV-2                         | Read-only. Transition design and effective text accepted by the director (t166u) | WP-GOV-2-IMPL                                                                                                      | Owner authorizations for WP-GOV-2-IMPL                                                                                                                                                                                             |
| WP-GOV-2-IMPL (SEQ-A)            | Not authorized                                                                   | One docs PR: masters, `reference/`, `strategy/`, verbatim and transcript rulings, archive; EDD-31–39, AM-12, AM-13 | Owner WP authorization under the existing strict rules (row 4 "until acceptance"; row 5 for `.prettierignore`); Preview by P-1 (row 8) or OD-5; separate ready and merge authorizations (row 6). WP-S1-0 option B is a separate WP |
| WP-CC-1 (SEQ-B, SEQ-C; proposed) | Not authorized                                                                   | Minimal Core Coordinator plus the read-only development-assignment demo (§5)                                       | WP-GOV-2-IMPL merged and verified; owner row 4 with row 5 items named; row 6. Yields to WP-RC-A                                                                                                                                    |
| P0 read-only feasibility         | Owner strategic approval OD-1 (t166u); off the WP-GOV-2-IMPL critical path       | Provider desk assessment (OTD-01/02), D-D test-environment proposal draft, OTD-09 source terms review              | No accounts, provisioning, paid commitments or live workflow execution                                                                                                                                                             |
| WP-RC-A (proposed; milestone A)  | Not authorized                                                                   | Synthetic Android → Core → browser demonstration in the isolated test environment                                  | Package §10: amendments AM-1–AM-5, AM-8 statement, AM-9; S1G1; rows 7, 10, 11                                                                                                                                                      |
| WP-S1-0                          | Held                                                                             | Folded into WP-GOV-2-IMPL (option B in principle)                                                                  | Exact file scope at implementation                                                                                                                                                                                                 |
| WP-S1-1                          | Held                                                                             | Generalized into WP-RC-A's route work (PSS-7, PSS-16)                                                              | Exact route scope stated in WP-RC-A                                                                                                                                                                                                |
| WP-S1-2 to WP-S1-6, WP-PM-1      | Structure accepted (RCA#797), not authorized                                     | Re-cut per the PSS disposition (DECISION_REGISTER §3)                                                              | Own authorizations                                                                                                                                                                                                                 |

**Sequence in force until acceptance:** RCA#820 §3 as modified by RCA#905 §6; the WP-S1-1 start gate (archived ADP §3) binds. PSS-7 is accepted in principle (EDD-25); it replaces that sequence only when the accepted plan lands.

**Roles in practice.** Implementation coordinator: the Rocket Core Architecture agent, also the document maintainer (OD-10). Rocket Core may draft updates; authoritative changes stay human-controlled.

## 2. Milestones (EDD-15)

|       | Milestone                                                                                                                                                                                                    | Depends on                                                                                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| **A** | Android → Core → browser demonstration on synthetic or controlled pages, with request history, execution status, token usage (or "unavailable"), estimated cost, a basic report and a verification reference | WP-RC-A only. **Not** on rental comps, MLS, Touchbase, Dropbox Sign, production activation or the four categories            |
| **B** | First useful real-world read-only workflow from a permitted source                                                                                                                                           | P0 source review (OTD-09), workflow choice (OTD-06), a public-read-only test boundary (Q-36), OD-2, OD-4; OD-3 if AI is used |
| **C** | First authenticated workflow                                                                                                                                                                                 | Re-authentication channel verified (OTD-05), row 10 provisioning                                                             |
| **D** | First consequential action with verified approval and execution                                                                                                                                              | OD-9, AM-7, AM-10, runtime approval (BROWSER_CONTROLS §0 row 17)                                                             |

Sequence IDs (t162u): SEQ-D = step 1, SEQ-E = MS-A, SEQ-F = MS-B, SEQ-G = the four categories.

## 3. Critical path to milestone A (shortest safe path)

P-1 (row 8) → SEQ-A (WP-GOV-2-IMPL) merged ∥ P0 (OD-1) → {WP-CC-1 (SEQ-B, SEQ-C)} ∥ {D-D proposal approved → isolated test environment (S1G1) and test credentials → WP-RC-A authorized, its amendments recorded first (SEQ-D ∥ SEQ-E)} → build (connectivity ∥ browser spike and engine ∥ minimal history and telemetry) → test APK (S1G3, S1G4) → demonstration → merge authorization. Production activation, containment lift and the RISK2-R7 plan are **not** on this path (EDD-16); they are on the live-pilot path. WP-CC-1 never gates WP-RC-A.

Not prerequisites for milestone A: every Stage 1 package, all four categories, dashboards, PM integration, a complete specialized agent.

## 4. Owner actions ahead (no USB or ADB)

Authorize P-1 (row 8) and WP-GOV-2-IMPL; approve the D-D proposal; authorize the test environment and test credentials; choose a provider and budget if paid (OD-2); authorize WP-RC-A; approve the test APK build and signing; download from an owner-only Drive HTTPS link, check SHA-256 and the signing fingerprint, install with "install unknown apps" allowed once then turned off; sign in; run the demonstration; authorize the merge.

## 5. WP-CC-1 acceptance (t164u §4; t166u §2D–E)

Accepted only when all hold:

1. Output is a proposal only; a compile-time type restriction prevents expressing approval or authorization (EDD-34).
2. Complete usage records for every run (dev class, off-repo JSONL; OD-12).
3. Boundary-policy verification passes (`boundary-policy.mjs`; ADR-001).
4. Zero retrieval misses across independently reviewed expected-rule fixtures; all applicable rules retrieved; missing, conflicting, ambiguous, stale, tampered or unresolvable rules escalate (EDD-35).
5. Isolation validated in the actual execution environment (launcher, module imports, filesystem, network, environment handling, Node version); otherwise stop and escalate (EDD-39).
6. Byte-identical canonical proposal output across runs; run metadata excluded.
7. A small independent restricted-context test. **A material failure escalates and blocks acceptance of the coordinator as reliable**; reporting it is not enough.
8. Required checks green; no new dependency; lockfile unchanged; independent review recorded.
