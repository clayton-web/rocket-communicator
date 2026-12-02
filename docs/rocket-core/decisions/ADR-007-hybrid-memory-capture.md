# ADR-007 — Hybrid memory capture

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved with clarifications (Phase 0A review, Decision 5)                                                                            |
| Approval | Batch ruling. Not unconditional approval of unread text. Text checked against the master document and the eight verification bullets. |

## Problem

Master document §13 says routine low-risk information may be captured automatically within a policy, and consequential changes require confirmation. An earlier draft of this architecture allowed memory only after an explicit "remember this". That draft is narrower than §13.

## Alternatives

1. Explicit confirmation for every memory row.
2. Hybrid: automatic capture of working context and low-risk user-stated preferences; confirmation for policy, money, legal rules, approval rules, conflicts, and anything affecting other people.
3. Automatic promotion of every model statement into permanent knowledge.

## Recommended approach

Alternative 2. Alternative 3 is forbidden by §13 ("must not automatically convert every AI-generated statement into permanent business knowledge") and by the communicator rule that silence is not approval.

## Rationale

Working context has to survive a multi-turn property conversation (§11) or stage 1 fails its own example. Organizational and legal memory is consequential and stays confirmed-only.

## Dependencies

ADR-006. A written allow-list of what "low-risk" includes before any automatic write of long-term personal memory. Until that list is approved, do not automatically promote preferences or model statements into long-term memory.

That limit is temporary. It is not a permanent prohibition on long-term memory. The full memory architecture remains the target. Do not build the complete memory engine in Phase 0.

The restriction never blocks persistence that safe workflow execution, approval enforcement, or audit requires. Those records are not "memory" in the §13 learning sense:

| Kind                             | What it is                                         | This MVP restriction                                |
| -------------------------------- | -------------------------------------------------- | --------------------------------------------------- |
| Temporary conversational context | The open turn and unconfirmed candidates           | Stored for the open case                            |
| Persistent workflow state        | Case and step status that must survive a restart   | Not blocked                                         |
| Approval records                 | Who approved which payload hash                    | Not blocked                                         |
| Execution audit records          | What was attempted and what the app confirmed      | Not blocked                                         |
| Long-term personalized memory    | Preferences and habits that change later behaviour | Temporary hold until an allow-list                  |
| Organizational knowledge         | Brokerage rules and procedures                     | Confirmation required; body stays in the owning app |
| Research knowledge               | Dated sources, not general legal rules             | Not built in Phase 0                                |
| Historical case knowledge        | Outcomes and lessons, not raw message bodies       | Not built in Phase 0                                |
| Development knowledge            | Rocket Dev opportunity notes                       | ADR-021 fields only; no implementation              |

## Consequences

The memory tables can exist before any background learner. Provenance fields from §14 are part of the contract even when only a subset is populated.

## Text verification

The allow-list gate is an MVP control. It does not permanently forbid §13 automatic capture of routine low-risk preferences once that list is approved. Organizational, legal, financial, and cross-user changes stay confirmation-only. No other unreported consequential decision was found. Flagged for the matrix, not returned as a new decision: the default "store nothing but working context" must stay labeled temporary.
