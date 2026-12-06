# Active Development Plan

> **Level 2 (load to plan or sequence work, at a WP transition or a handover).** Pinned to main `8bc5925`; EDD-n rulings are repository-effective from the WP-GOV-2-IMPL merge (director ruling t184u R3), except items marked "in principle" or "proposed". Sequencing only; it authorizes nothing. Authorization: GOVERNANCE_AND_SECURITY §5. Facts and gate states: PROJECT_STATE. Estimates and their assumptions: Phase G resolution package §7 (moves to `strategy/FIRST_MILESTONE_AND_ESTIMATES.md` at implementation).

## 1. Work packages

| WP                           | State                                                                                   | Next step                                                                                                                                                                                                | Needs                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| WP-GEN-1                     | CLOSED                                                                                  | —                                                                                                                                                                                                        | —                                                                                                                                 |
| WP-GOV-2                     | Read-only. Transition design and effective text accepted by the director (t166u)        | WP-GOV-2-IMPL                                                                                                                                                                                            | Owner authorizations for WP-GOV-2-IMPL                                                                                            |
| WP-GOV-2-IMPL (SEQ-A)        | MERGED and verified (PR #9, `8bc5925`, 2026-12-04); P-1 closed                          | —                                                                                                                                                                                                        | —                                                                                                                                 |
| WP-CC-1′                     | In progress under owner authorization (C); ready and merge need separate authorizations | Minimal Core Coordinator and the typed AgentCapability registry for business capabilities (§5). The development-coordination demo is deferred; reusable parts are kept for Rocket Dev (optional WP-CC-2) | Ready and merge authorizations. It never gates WP-RC-A′ (t184u R6)                                                                |
| P0 read-only feasibility     | Owner strategic approval OD-1 (t166u); off the WP-GOV-2-IMPL critical path              | Provider desk assessment (OTD-01/02), D-D test-environment proposal draft, OTD-09 source terms review                                                                                                    | No accounts, provisioning, paid commitments or live workflow execution                                                            |
| WP-RC-A′ (milestone A, MS-A) | In progress under owner authorization (D)                                               | §6 below                                                                                                                                                                                                 | Ready and merge need separate owner authorizations (row 6). Phone demonstration needs D-D provisioning, an APK and rows 7, 10, 11 |
| WP-AGENT-1 (proposed, MS-G1) | Not authorized                                                                          | Bounded AI browser loop on synthetic tasks, approval pause, token and cost fields                                                                                                                        | WP-RC-A′ adapter interface fixed; OD-3 provider and model; row 16 budgets; own authorization                                      |
| WP-PILOT-1 (proposed, MS-G2) | Not authorized                                                                          | Allowlisted public sites from Android, kill switch, owner-only environment                                                                                                                               | PS-R allowlist, Q-31 kill switch, ENV-1 scope, a commercially permitted host before business workloads (t183u), own authorization |
| WP-S1-0                      | Held                                                                                    | Folded into WP-GOV-2-IMPL (option B in principle)                                                                                                                                                        | Exact file scope at implementation                                                                                                |
| WP-S1-1                      | Held                                                                                    | Generalized into WP-RC-A's route work (PSS-7, PSS-16)                                                                                                                                                    | Exact route scope stated in WP-RC-A                                                                                               |
| WP-S1-2 to WP-S1-6, WP-PM-1  | Structure accepted (RCA#797), not authorized                                            | Re-cut per the PSS disposition (DECISION_REGISTER §3)                                                                                                                                                    | Own authorizations                                                                                                                |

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

## 3. Critical path to milestone A (shortest safe path)

P-1 (row 8) → SEQ-A (WP-GOV-2-IMPL) merged ∥ P0 (OD-1) → {WP-CC-1 (SEQ-B, SEQ-C)} ∥ {D-D proposal approved → isolated test environment (S1G1) and test credentials → WP-RC-A authorized, its amendments recorded first (SEQ-D ∥ SEQ-E)} → build (connectivity ∥ browser spike and engine ∥ minimal history and telemetry) → test APK (S1G3, S1G4) → demonstration → merge authorization. Production activation, containment lift and the RISK2-R7 plan are **not** on this path (EDD-16); they are on the live-pilot path. WP-CC-1 never gates WP-RC-A.

Not prerequisites for milestone A: every Stage 1 package, all four categories, dashboards, PM integration, a complete specialized agent.

## 4. Owner actions ahead (no USB or ADB)

Authorize P-1 (row 8) and WP-GOV-2-IMPL; approve the D-D proposal; authorize the test environment and test credentials; choose a provider and budget if paid (OD-2); authorize WP-RC-A; approve the test APK build and signing; download from an owner-only Drive HTTPS link, check SHA-256 and the signing fingerprint, install with "install unknown apps" allowed once then turned off; sign in; run the demonstration; authorize the merge.

## 5. WP-CC-1′ acceptance (director t221u §3; MVF re-aim, t167u and t168u)

The dev-focused WP-CC-1 criteria (t164u §4; t166u §2D–E) move with the development-coordination demo to the optional WP-CC-2 for Rocket Dev: the dev adapter and its isolation validation (EDD-39), off-repo dev usage records (OD-12), governance-rule fixtures and the restricted-context fresh-agent test. They return when WP-CC-2 is authorized.

WP-CC-1′ is accepted only when all hold:

1. Coordinator output is a decision or proposal only; a compile-time type restriction prevents expressing approval or authorization (EDD-34).
2. Complete usage records for every execution, failures included, attributable to request, capability id and version, organization and actor, with measurement classes (ADR-020 AM-2).
3. Boundary-policy verification passes (`boundary-policy.mjs`; ADR-001): pure logic in `packages/rocket-core`, adapters in `apps/web/lib/core`.
4. Code-defined registry (ADR-004): unknown, disabled or duplicate capabilities fail closed. Instruction retrieval returns every applicable instruction by capability id; missing, conflicting, ambiguous, stale, tampered or unresolvable instructions escalate, never default-allow (EDD-35); zero misses across expected-instruction fixtures reviewed by someone other than the implementer.
5. Permission, risk and budget checks run before delegation. A consequential action stops with approval required until WP-AGENT-1 adds the approval pause.
6. Byte-identical canonical coordinator decision across runs for the same input and pins; run metadata excluded.
7. Completion requires verification independent of the executor; otherwise the outcome is `failed` or `outcome_uncertain`, never `completed`.
8. WP-RC-A′ acceptance (§6) still holds; required checks green; no new dependency; lockfile unchanged; no schema, migration or contract change; independent review recorded.

## 6. WP-RC-A′ scope and acceptance (MS-A; authoritative home; sources: DECISION_REGISTER §2c, ADR-020 AM-2, ADR-022, BROWSER_CONTROLS §0–§1)

**Builds (local and synthetic only; 0 AI tokens):** the four U-1 routes (turn, read-state; confirm and reject unused until WP-AGENT-1); one CoreRequest per turn, idempotent on repeated taps; the four `core_*` tables; one workflow, `synthetic-page-read`, from a temporary one-entry table whose interface is compatible with the intended `AgentCapability` registry (no orchestration framework; WP-CC-1′ replaces it); one execution interface (ADR-022) with a self-hosted Playwright adapter run against localhost fixtures; usage records with measurement classes (ADR-020 AM-2); a deterministic on-demand report over `core_*`; one Android chat screen (send, poll status and result, history, report). The Core flag defaults to off and routes refuse server-side when off.

**Environment:** an isolated executing sandbox, a disposable local database, synthetic fixtures. No production credentials or data, no external website, no live business action, no AI provider call, no production migration or deployment. Local Chromium success is not proof of Vercel compatibility.

**Per-execution budgets (accepted by the owner in the WP authorization):** at most 20 steps, 0 AI tokens, 120 seconds, 2 read-only retries, estimated cost at most US$0.05. Hitting a limit: stop and report.

**Acceptance:**

1. A turn creates exactly one CoreRequest; repeated taps do not create another.
2. The request routes to `synthetic-page-read`; the execution reaches `completed` with a verification reference from Core's own independent read-back, not the engine's claim.
3. Status is readable while running and a result on completion; history lists the request.
4. `report` returns a deterministic answer over `core_*` and states its measurement classes and missing-data counts. Calculated costs are never shown as charges; tokens and cost show "n/a" where Unavailable.
5. A fixture page carrying injected instructions is ignored, recorded as `injection_suspected` and the run stops (BX-1, BX-15 for synthetic pages).
6. A synthetic 429 with Retry-After gives one bounded retry after the stated delay, recorded with `isRetry`; a synthetic 403 gives no retry and a stop (BX-14).
7. A budget breach stops and is reported.
8. With the Core flag off, the routes refuse server-side.
9. Deterministic execution: the same fixture and input give the same result and verification reference across runs.
10. Migration safety: the migration is one additive directory, changes no existing table, and the repository boundary test shows only Core repositories touch `core_*`.
11. `pnpm test:db` and `pnpm test:ai` pass locally with isolated test data and mocked AI providers; the four required CI checks pass.
12. After merge only (the merge authorization): production alias, rulesets and settings are unchanged.
