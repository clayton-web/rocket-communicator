# Continuous optimization strategy (t3u §11)

> **DRAFT (WP-GOV-2 Phase D).** Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). This document is conceptual. Optimization _recommends_ changes and never applies them by itself (t3u §11 last paragraph; Rocket Dev boundary, `docs/rocket-core/ROCKET-DEV.md`: no automated edits or deploys; ADR-008 autonomy ≤ 2). ⚠ Using operational telemetry as optimization input conflicts with the rule that it is never promoted into learning input (D113) and with observation-only learning (D155). D113, D155 and D184 remain binding; nothing here is in force.

## 1. Signals and how each is derived (deterministic queries over TASK_HISTORY_TELEMETRY_REPORTING records)

| t3u §11 signal                         | Deterministic derivation                                                                                                                                                                                                                                                                                                                | Data needed                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Frequently repeated requests           | Count tasks by `workflowId` plus normalized parameter shape (not text) per period                                                                                                                                                                                                                                                       | Task                                        |
| Repeated browser interaction sequences | Hash each browser-ai execution's step trace (action type, selector and URL path pattern; no page text) and count identical or near-identical hashes                                                                                                                                                                                     | Step traces (workflow knowledge class)      |
| High token consumption                 | Sum of reported tokens by workflow and agent; share of total                                                                                                                                                                                                                                                                            | UsageRecord                                 |
| Expensive execution methods            | Cost per completed task by `method` within the same workflow                                                                                                                                                                                                                                                                            | UsageRecord and Execution                   |
| Slow workflows                         | p50 and p90 `durationMs` by workflow, excluding owner wait states (awaiting_approval, awaiting_owner_auth)                                                                                                                                                                                                                              | Execution plus state timestamps             |
| Frequent errors                        | Counts by `errorClass` and workflow                                                                                                                                                                                                                                                                                                     | Execution                                   |
| Repeated clarification                 | Tasks entering `awaiting_clarification`, by workflow and question type                                                                                                                                                                                                                                                                  | Task state history                          |
| Unnecessary AI calls                   | AI calls whose output was a constant or a deterministic function of their inputs (for example the same extraction result across runs), and AI steps on pages where a deterministic script also succeeded (from offline replay on recorded synthetic fixtures; live shadow runs count as row 17 executions and need workflow activation) | UsageRecord and traces                      |
| Suited to deterministic software       | Workflows whose AI steps show stable outputs or traces. Stability is judged from the evidence in hand. A sample size is not a mandatory threshold (PRODUCT_ROADMAP launch baseline, EDD-55)                                                                                                                                             | Derived                                     |
| Suited to direct API                   | Workflows touching a site in the API catalogue (Dropbox Sign, Drive, Touchbase ICS) via browser                                                                                                                                                                                                                                         | Workflow definition plus a static catalogue |
| Suited to reusable browser automation  | Stable trace hashes on sites without a permitted API                                                                                                                                                                                                                                                                                    | Derived                                     |

**Known evidence for the first candidates** (from WORKFLOW_KNOWLEDGE; frequencies observed in transcripts, low sample size)

- Rental comps: four requests between Oct and Nov. A stable output shape (CSV, range, links) suggests a deterministic stats and templating step.
- Dropbox Sign field placement was redone manually: there are fixed initials and signature rules. Template plus API is a strong candidate.
- Showing texts follow a fixed template plus a sheet read.

## 2. Prioritization

Each candidate gets a scored card. Every input is labelled **observed** or **estimated**.

| Factor                                             | Source                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| Execution frequency (per month)                    | Observed                                                             |
| Current cost per run and per month                 | Observed (reported or estimated classes carried through)             |
| Potential cost reduction                           | Estimated, using the pricing basis plus the expected method change   |
| Potential time savings (elapsed and owner minutes) | Estimated; needs an owner-supplied baseline                          |
| Reliability improvement (failure-rate delta)       | Observed current, estimated future                                   |
| Implementation effort                              | Engineering estimate                                                 |
| Security implications                              | Qualitative: new credentials or scopes, external writes, site policy |

**Ranking**

- Ranking is deterministic: (monthly saving + time value) ÷ effort.
- Security-negative items are flagged and never auto-ranked to the top.
- AI may write the explanatory paragraph only (t3u §10 split).

## 3. Before and after comparison

- Every optimization becomes a **new workflow version**. Executions record `workflowVersion`.
- The comparison window covers N executions or D days before and after. It reports:
  - cost per completed task;
  - p50 and p90 duration;
  - failure rate, retry rate and clarification rate;
  - AI tokens per task.

  Measurement-class mixes are shown. If the before and after classes differ, for example estimated before and reported after, the report says so.

- Report `insufficient_data` when a before-and-after comparison lacks enough evidence to support the claimed delta, for example fewer than 10 runs per side. That label is a reporting example, not a wait before a recommendation (PRODUCT_ROADMAP launch baseline, EDD-55).

## 4. Observed versus estimated

- **Observed**: computed from recorded executions.
- **Estimated**: projections, plus any value with a non-`reported` measurement class.

Reports never present an estimate as a saving achieved. "Time Rocket saved me" is always estimated and needs owner-confirmed manual baselines per workflow (OTD-14).

## 5. Authorization limits

**Optimization may**

- compute signals;
- draft recommendations;
- draft a candidate deterministic script for human review (only once Rocket Dev or coding work is authorized). A branch or push is a GOVERNANCE row 3 action needing owner WP authorization plus GO, and Preview shares production credentials (PREVIEW). Automated optimization never creates branches or pushes (BX-9).

**Optimization may not**, without explicit authorization:

- modify production workflow definitions;
- switch execution methods;
- add integrations or credentials;
- grant permissions;
- change approval or gated-step behaviour;
- raise limits.

Each such change follows the normal package, review, merge and release separation (ROCKET-DEV constraints). The kill switch and limits apply to new versions from their first run.

## 6. Timing

- **First milestone**: record the fields only (traces, method, version, usage).
- **Recommendations** start whenever evidence shows sufficient value (PRODUCT_ROADMAP launch baseline, EDD-55). They do not wait for a duration, a task count or a correction-cycle count. The former figure of about 4 weeks or about 50 executions, whichever comes later, is not a waiting period, a start gate or a STOP condition. Example sample sizes in §1 and §3 illustrate a draft card. They are not mandatory thresholds.
- Expenditure limits, security boundaries, permissions, operational timeouts, independent verification and signed restrictions are unchanged (same roadmap paragraph).

## 7. Learning Decision Engine (strategic direction)

Director formulation t247u Parts G and E6; owner ratification (DOC-1); not operational authorization. Register entry: DECISION_REGISTER §2d (EDD-47). Knowledge governance standard: `deliverables/09-memory.md`. Nothing here is in force. D113, D155 and D184 remain binding. The Learning Decision Engine is a logical responsibility within Learning. It is not a separate service, agent, database or mandatory implementation.

It determines whether an event warrants learning, whether retention and use are permitted, what should be learned, which method is appropriate, how much time, processing and expenditure are justified, how the learning should be applied, and whether it produces measurable improvement.

- **Events (G1).** Possible triggers include user corrections, new authoritative information, recurring tasks, verified success and failure, stale or conflicting knowledge, expensive execution, missing capabilities, authorized demonstrations and material objective changes. Prefer deterministic event detection over continuous AI scanning.
- **Eligibility and value (G2).** Permission, privacy, ownership, retention, security and governance are checked before any value assessment. Only eligible information is assessed. Do not set permanent scoring weights without operational evidence.
- **Proportionate response (G3).** Discard, keep temporary context, record a permitted observation, consolidate existing knowledge, research, refine instructions, improve a workflow, add a regression test, or propose deterministic software. Select the smallest justified response.
- **Methods (G4).** Reactive learning, active research, authorized observation, outcome-based learning, comparison, consolidation, cross-domain transfer and controlled experiments are methods inside this one responsibility, not subsystems.
- **Meta-learning (G5).** Judge learning by reuse, accuracy, less repeated research, less time and cost, fewer recurring mistakes, better verified outcomes and the maintenance burden. Use that evidence to improve selection, retention and investment. Meta-learning does not require model retraining. Thresholds evolve from operational evidence.
- **Self-maintenance (E6).** Identify stale, conflicting, duplicate or missing knowledge, obsolete instructions, broken integrations, recurring failures, underperforming capabilities, excessive AI use and deterministic automation opportunities. Prioritize by risk, frequency, impact, value, effort and confidence. Future controlled self-development may prepare a specification, delegate bounded development, test a proposal and present it for approval. Changes stay auditable, testable, reversible where practical and authorized. Rocket Core must not expand its own permissions, bypass governance, approve its own consequential changes or deploy unauthorized modifications.
- **Learning investment.** Investment, retention and maintenance stay proportionate to expected future usefulness (Part B principle 4; Part H). Measure cost and benefit. Unvalidated learning stays isolated from authoritative knowledge.
