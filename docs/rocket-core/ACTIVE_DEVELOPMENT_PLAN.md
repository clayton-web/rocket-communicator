# Active Development Plan

> **Level 2 (load to plan or sequence work, at a WP transition or a handover).** Responsibility: sequencing of work; it authorizes nothing. Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). EDD-n rulings are repository-effective from the WP-GOV-2-IMPL merge (PR #9, `8bc5925`; director ruling t184u R3), except items marked "in principle" or "proposed". Sequencing only; it authorizes nothing. Authorization: GOVERNANCE_AND_SECURITY §5. Facts and gate states: PROJECT_STATE. Estimates and their assumptions: Phase G resolution package §7 (moves to `strategy/FIRST_MILESTONE_AND_ESTIMATES.md` at implementation).

## 1. Work packages

| WP                           | State         | Next step                                                                                             | Needs                                                                                                                             |
| ---------------------------- | ------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| WP-GEN-1                     | PROJECT_STATE | —                                                                                                     | —                                                                                                                                 |
| WP-GOV-2                     | PROJECT_STATE | —                                                                                                     | —                                                                                                                                 |
| WP-GOV-2-IMPL (SEQ-A)        | PROJECT_STATE | Merged and verified (PR #9, `8bc5925`, 2026-12-04); P-1 closed. Historical                            | —                                                                                                                                 |
| WP-CC-1′                     | PROJECT_STATE | Closed. The acceptance text was removed after transfer; it is in Git at `e7496600`                    | —                                                                                                                                 |
| P0 read-only feasibility     | PROJECT_STATE | Provider desk assessment (OTD-01/02), D-D test-environment proposal draft, OTD-09 source terms review | No accounts, provisioning, paid commitments or live workflow execution                                                            |
| WP-RC-A′ (milestone A, MS-A) | PROJECT_STATE | Closed. §6 is a retirement pointer                                                                    | —                                                                                                                                 |
| WP-AGENT-1 (proposed, MS-G1) | PROJECT_STATE | §5 (recorded; not authorized)                                                                         | Own authorization; OD-3 provider and model; row 16 budgets. Not granted by (DOC-1)                                                |
| WP-PILOT-1 (proposed, MS-G2) | PROJECT_STATE | Allowlisted public sites from Android, kill switch, owner-only environment                            | PS-R allowlist, Q-31 kill switch, ENV-1 scope, a commercially permitted host before business workloads (t183u), own authorization |
| WP-S1-0                      | PROJECT_STATE | Folded into WP-GOV-2-IMPL (option B in principle)                                                     | Exact file scope at implementation                                                                                                |
| WP-S1-1                      | PROJECT_STATE | Generalized into WP-RC-A's route work (PSS-7, PSS-16)                                                 | Exact route scope stated in WP-RC-A                                                                                               |
| WP-S1-2 to WP-S1-6, WP-PM-1  | PROJECT_STATE | Re-cut per the PSS disposition (DECISION_REGISTER §3)                                                 | Own authorizations                                                                                                                |

**Sequence in force until acceptance:** RCA#820 §3 as modified by RCA#905 §6; the WP-S1-1 start gate (archived ADP §3) binds. PSS-7 is accepted in principle (EDD-25); it replaces that sequence only when the accepted plan lands.

**Roles in practice.** Implementation coordinator: the Rocket Core Architecture agent, also the document maintainer (OD-10). Rocket Core may draft updates; authoritative changes stay human-controlled.

## 2. Milestones (EDD-15)

|           | Milestone                                                                                                                                                                                                    | Depends on                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| **A**     | Android → Core → browser demonstration on synthetic or controlled pages, with request history, execution status, token usage (or "unavailable"), estimated cost, a basic report and a verification reference | WP-RC-A only. **Not** on rental comps, MLS, Touchbase, Dropbox Sign, production activation or the four categories            |
| **B**     | First useful real-world read-only workflow from a permitted source                                                                                                                                           | P0 source review (OTD-09), workflow choice (OTD-06), a public-read-only test boundary (Q-36), OD-2, OD-4; OD-3 if AI is used |
| **C**     | First authenticated workflow                                                                                                                                                                                 | Re-authentication channel verified (OTD-05), row 10 provisioning                                                             |
| **D**     | First consequential action with verified approval and execution                                                                                                                                              | OD-9, AM-7, AM-10, runtime approval (BROWSER_CONTROLS §0 row 17)                                                             |
| **MS-G1** | AI loop completes multi-step synthetic tasks with an approval pause and verified results, tested from Android                                                                                                | WP-AGENT-1                                                                                                                   |
| **MS-G2** | Owner tasks on allowlisted public sites from Android with history and telemetry                                                                                                                              | WP-PILOT-1                                                                                                                   |

Sequence IDs (t162u): SEQ-D = step 1, SEQ-E = MS-A, SEQ-F = MS-B, SEQ-G = the four categories.

**Current near-term sequence (owner direction 2026-12-09; PRODUCT_ROADMAP §2, EDD-55).** This plan authorizes nothing. Steps 1–4 are authorized, local, and $0. Steps 5–7 need separate owner authorization. Milestones A–D and MS-G1–MS-G2 above are unchanged. Authorization status: PROJECT_STATE.

## 3. Critical path to milestone A (shortest safe path)

P-1 (row 8) → SEQ-A (WP-GOV-2-IMPL) merged ∥ P0 (OD-1) → {WP-CC-1 (SEQ-B, SEQ-C)} ∥ {D-D proposal approved → isolated test environment (S1G1) and test credentials → WP-RC-A authorized, its amendments recorded first (SEQ-D ∥ SEQ-E)} → build (connectivity ∥ browser spike and engine ∥ minimal history and telemetry) → test APK (S1G3, S1G4) → demonstration → merge authorization. Production activation, containment lift and the RISK2-R7 plan are **not** on this path (EDD-16); they are on the live-pilot path. WP-CC-1 never gates WP-RC-A.

Not prerequisites for milestone A: every Stage 1 package, all four categories, dashboards, PM integration, a complete specialized agent.

## 4. Owner actions ahead (no USB or ADB)

Authorize P-1 (row 8) and WP-GOV-2-IMPL; approve the D-D proposal; authorize the test environment and test credentials; choose a provider and budget if paid (OD-2); authorize WP-RC-A; approve the test APK build and signing; download from an owner-only Drive HTTPS link, check SHA-256 and the signing fingerprint, install with "install unknown apps" allowed once then turned off; sign in; run the demonstration; authorize the merge.

## 5. WP-AGENT-1 requirements (recorded; not authorized)

Director formulation t247u Part J; owner ratification (DOC-1); not operational authorization. Register entry: DECISION_REGISTER §2d (EDD-51). Carried by reference to t247u Part J. This section does not authorize hosted execution, a CI change, learning or retention activation, or setting `CORE_ENABLED`.

S1 (local, mocked, no spend), including the targeted-verification corrections, is in draft PR #13 and is awaiting an independent re-check. That is not a resolution of the pre-hosted conditions and does not authorize AG2, hosted execution, or a live model call.

- **J1. Instruction integrity and context provenance.** F-02 and F-08, as amended: instruction pins bind to authoritative source content, meaningful revisions and deterministic applicability; context supplied to AI is reconstructable through authoritative versioned references. A digest alone is insufficient.
- **J2. Lifecycle, approval and execution.** F-05: the accepted schema and API direction, including an approval pause, execution methods, capability identity, model attribution and existing telemetry. Approval binds the exact authorized action, target, actor, organization, payload, expiry and permissions. Expenditure limits are enforced before AI calls. For delegated runs, completion requires independent verification. The verification basis is `outcome_kind` `recorded` versus `verified_read_back`. No new column.
- **J3. Mandatory pre-hosted conditions.** The conditions in `reference/CONTAINMENT_AND_RISKS.md` §2 (J3-W1 through J3-STATUS) are resolved, or independently shown safely prevented, before hosted execution. Previously disclosed residuals stay until resolved or shown safe.
- **J4. AI infrastructure and evaluation.** F-18: reuse existing AI infrastructure where suitable. F-19: a bounded synthetic evaluation set, using reliable task and execution records. Mocked integration success is not model intelligence or operational success. Live model evaluation needs separate authorization.
- **J5. Remaining controls.** Critical lifecycle tests need appropriate automated coverage. Any CI change needs explicit authorization. AM-2 condition 6 remains mandatory before hosted execution. D3 remains deferred and is not edited. `CORE_ENABLED` remains unset until separately authorized. Skipped tests are not passes. No separate recovery service, sweeper, database or other infrastructure without demonstrated necessity and separate authorization.

## 6. Retired WP-RC-A′ scope and acceptance

Retired at main `e7496600`. The former scope and acceptance text, including acceptance item 5 (the synthetic-page injection stop), is in Git at that commit. `packages/rocket-core/src/instructions.ts` cites this section and is unchanged.
