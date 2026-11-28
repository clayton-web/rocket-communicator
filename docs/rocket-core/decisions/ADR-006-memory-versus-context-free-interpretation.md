# ADR-006 — Core memory must not enter the communicator first-pass prompt yet

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §12 and §15 require persistent memory and selective retrieval in later interactions. Communicator AI law forbids putting Owner history or BC property-management context into the first-pass interpretation (`docs/AI_CONSTITUTION.md` § Interpretation). Learning evidence is dormant (`docs/PROJECT_CONSTITUTION.md` § Learning).

## Alternatives

1. Inject Core memory into `POST /api/v1/manual-captures` immediately.
2. Keep that route context-free. Core may use confirmed memory after interpretation, for orchestration, clarification, and answers.
3. Build no memory until the AI constitution is amended.

## Recommended approach

Alternative 2 for stages 1–3. Alternative 1 requires an AI constitution amendment and is not part of this proposal.

## Rationale

Stage 1 can resolve a property with software after a context-free interpretation. That meets the milestone without breaking current AI law. §15 also says learning is structured records, not model retraining.

## Dependencies

ADR-007 for what may be stored. A later, explicit amendment if a second interpretation pass should see confirmed context.

## Consequences

The first demonstration will ask a clarifying question when the utterance does not identify a property, rather than guessing from memory. That is the safer behavior while the constitution stands.
