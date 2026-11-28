# ADR-008 — Stages 1–3 stop at approved execution

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved in principle — subject to text verification                                                                                  |
| Approval | Batch ruling. Not unconditional approval of unread text. Text checked against the master document and the eight verification bullets. |

## Problem

Master document §16 defines autonomy levels 0 through 4. New write capabilities should require approval unless a policy says otherwise (§17). Communicator AI law stops consequential actions at human approval (`docs/AI_CONSTITUTION.md` § Learning ladder).

## Alternatives

1. Enable level 3 (authorized autonomy) for property linking in stage 1.
2. Cap stages 1–3 at level 2 (approved execution) for writes, and level 0 for reads.
3. Skip the level model and hard-code confirmations.

## Recommended approach

Alternative 2, implemented with the §16 vocabulary so level 3 and level 4 do not require a new model later. Level 3 and level 4 are not granted.

## Rationale

Property linking and maintenance creation are consequential. The PM context route is read-only and fits level 0. The level model is policy data, not a reason to turn autonomy on.

## Dependencies

ADR-014. Application permissions still apply; a Core grant cannot override them (§16).

## Consequences

Every maintenance create and every task accept needs a confirmation of that payload. A changed parameter invalidates the approval (§17).

## Text verification

Checked against master document §§4–22 and Phase 0 rulings §2. No conflicting data ownership, no unauthorized implementation scope, no permanent restriction created from an MVP limit, no weakened approval rule, and no new infrastructure were found in this record. Deferred work stays labeled deferred. No unreported consequential decision was found that is outside the summarized agreement already covered by the batch ruling.
