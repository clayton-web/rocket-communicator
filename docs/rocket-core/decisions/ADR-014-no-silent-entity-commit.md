# ADR-014 — Ambiguous entities are not committed before a write

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §10 forbids silently selecting an ambiguous property, tenant, or other consequential entity before a write. The PM context API defines its own auto-link eligibility (`clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md` § Auto-link policy).

## Alternatives

1. Honor PM auto-link and attach the property without a tap.
2. Show candidates. Require a confirmation before a task accept or any other write uses the entity. A single high-confidence candidate may be displayed as the suggested choice and still requires a confirm before the write.
3. Always ask even when the user supplied an explicit id.

## Recommended approach

Alternative 2. Explicit identifiers (§10 item 1) may skip the candidate list and still be shown on the confirmation. Unknown confidence values are not eligible, matching the PM contract.

## Rationale

Auto-link is a read-side convenience. Using it to create a task would make a deterministic matcher the approver. §17 says approval applies to the specific action and parameters.

## Dependencies

ADR-005, ADR-008.

## Consequences

The stage 1 example ("Hammond") asks which property if more than one candidate returns. Zero candidates proceed only if the user accepts an unlinked task, and the case records that no property was resolved.
