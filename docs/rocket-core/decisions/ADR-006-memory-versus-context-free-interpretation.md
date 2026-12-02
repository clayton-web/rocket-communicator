# ADR-006 — Core memory must not enter the communicator first-pass prompt yet

| Field    | Value                                                                |
| -------- | -------------------------------------------------------------------- |
| Date     | 2026-11-28                                                           |
| Status   | Modified — Phase 0 basis (D3)                                        |
| Approval | Approved as an MVP processing strategy, not a permanent restriction. |

## Problem

Master document §12 and §15 require persistent memory and selective retrieval in later interactions. Communicator AI law forbids putting Owner history or BC property-management context into the first-pass interpretation (`docs/AI_CONSTITUTION.md` § Interpretation). Learning evidence is dormant (`docs/PROJECT_CONSTITUTION.md` § Learning).

## Alternatives

1. Inject Core memory into `POST /api/v1/manual-captures` immediately.
2. Keep that route context-free. Core may use confirmed memory after interpretation, for orchestration, clarification, and answers.
3. Build no memory until the AI constitution is amended.

## Ruling (D3): MODIFY

A context-free first AI pass is approved for the initial task-capture workflow: intent, explicit task fields, possible entity references, requested dates, and missing information. It is an MVP strategy. It is not a permanent ban on contextual reasoning.

Sequence: deterministic interpretation where practical, then AI on unstructured input, then validation, then authorized retrieval of confirmed context, then deterministic entity resolution, then targeted contextual AI only when needed, then clarification, then preparation of the action. The first pass does not receive unrestricted application records or persistent memory. Later reasoning may receive the minimum authorized context. Confirmed case state is authoritative and can be corrected. The user should not have to restate information Core has already established.

A permanently context-free architecture would conflict with personalized intelligence and multi-turn context (master document §§6, 11, 12). That conflict is resolved by this ruling.

## Recommended approach

Alternative 2 for the first pass of the initial workflow only. A later, bounded contextual pass is part of the architecture and is not authorized as implementation in Phase 0.

## Rationale

Stage 1 can resolve a property with software after a context-free interpretation. That meets the milestone without breaking current AI law. §15 also says learning is structured records, not model retraining.

## Dependencies

ADR-007 for what may be stored. A later, explicit amendment if a second interpretation pass should see confirmed context.

## Consequences

The first demonstration will ask a clarifying question when the utterance does not identify a property, rather than guessing from memory. That is the safer behavior while the constitution stands.
