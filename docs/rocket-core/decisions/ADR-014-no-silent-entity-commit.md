# ADR-014 — Ambiguous entities are not committed before a write

| Field    | Value                                                                    |
| -------- | ------------------------------------------------------------------------ |
| Date     | 2026-11-28                                                               |
| Status   | Modified — Phase 0 basis (D4)                                            |
| Approval | Approved as software verification, not as permanent manual confirmation. |

## Problem

Master document §10 forbids silently selecting an ambiguous property, tenant, or other consequential entity before a write. The PM context API defines its own auto-link eligibility (`clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md` § Auto-link policy).

## Alternatives

1. Honor PM auto-link and attach the property without a tap.
2. Show candidates. Require a confirmation before a task accept or any other write uses the entity. A single high-confidence candidate may be displayed as the suggested choice and still requires a confirm before the write.
3. Always ask even when the user supplied an explicit id.

## Ruling (D4): MODIFY

Every property-related write requires a resolved authoritative property id, verified user access, verified organization scope, action permission, and a validated relationship between the action and the property. That software check is permanent.

Explicit user confirmation of the property is not a permanent separate step before every write. In Stages 1 and 3 it is an initial safety measure and is normally folded into the action approval ("Create a maintenance request for the dishwasher leak at 1587 Hammond?"). A separate clarification is mandatory when several matches exist, the reference is ambiguous, the property differs from established context, the id cannot be verified, access is uncertain, or the action conflicts with confirmed context.

A previously confirmed property may be reused without another manual confirmation only in a future authorized autonomous workflow, under policy. Levels 3 and 4 are not granted now.

## Recommended approach

Software verification on every property-related write. Explicit confirmation is part of the action approval during the initial stages, and is a separate question only in the ambiguity cases above. Unknown PM confidence values stay ineligible for a silent choice.

## Rationale

Auto-link is a read-side convenience. Using it to create a task would make a deterministic matcher the approver. §17 says approval applies to the specific action and parameters.

## Dependencies

ADR-005, ADR-008.

## Consequences

The stage 1 example ("Hammond") asks which property if more than one candidate returns. Zero candidates proceed only if the user accepts an unlinked task, and the case records that no property was resolved.
