# ADR-007 — Hybrid memory capture

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved in principle — subject to text verification                                                                                  |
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

ADR-006. A written allow-list of what "low-risk" includes before any automatic write in production. Default until that list is approved: store working-context turns for the open case only, and store nothing else automatically.

## Consequences

The memory tables can exist before any background learner. Provenance fields from §14 are part of the contract even when only a subset is populated.

## Text verification

The allow-list gate is an MVP control. It does not permanently forbid §13 automatic capture of routine low-risk preferences once that list is approved. Organizational, legal, financial, and cross-user changes stay confirmation-only. No other unreported consequential decision was found. Flagged for the matrix, not returned as a new decision: the default "store nothing but working context" must stay labeled temporary.
