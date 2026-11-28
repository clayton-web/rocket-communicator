# 17. Phased implementation plan

§25–§28 and §50. The goal is a working demonstration through the original three stages, not the full platform.

**Treatment:** this plan is foundational contract only now. The only "implement now" code is the pure module in Phase 0, and only after ADR-001 and ADR-015.

## Phase 0 — contracts and a pure module

Already done in this pull request: repository audit, ownership, capability contracts, entity-reference shape, memory and permission policies, workflow and audit states, reminder audit, outstanding decisions.

Still required before stage 1 persistence, and not done here:

1. Owner approves the blocking ADRs (deliverable 21).
2. Owner protects communicator `main` (ADR-015).
3. First code slice: `packages/rocket-core` domain and registry, unit tests, no route, no migration.
4. PM naming cleanup (ADR-011) in the PM repository, after the owner confirms no live `rocket-core` links.

Do not build memory learners, a PWA, a second service, or a workflow designer in Phase 0 (§25).

## Stage 1 — context-aware task capture

The §26 example: "Remind me tomorrow to follow up with the owner of Hammond about the garage door."

Software resolves Hammond through `pm.property.find`. The user confirms. The communicator creates the task. Core stores the link and the requested follow-up. No email is sent (ADR-009). Ambiguous Hammond matches ask a question (ADR-014).

Blocked on a development PM credential (ADR-016) and a named non-production PM database (ADR-017) before any live read.

## Stage 2 — read-only PM answers

New PM read capabilities where v1 context is not enough. Software retrieves. An optional model summarizes only those rows. No writes.

## Stage 3 — approved maintenance create

ADR-010 endpoint in PM. Approval of the exact payload. Idempotency. Staging rehearsal from deliverable 16. Then a production flag that defaults off.

## After the demonstration

Commercial PWA shell, durable memory beyond working context, inspection reads, conditional reminders, autonomy levels 3 and 4, screen capture. All defer (§29 in the master document). Each needs its own approval.

## Order inside a stage

Contracts and the owning application's change first. Communicator constitution changes, if a later stage needs them, happen before code relies on them (`docs/ENGINEERING_WORKFLOW.md` § Design and documentation sequencing). This plan does not make those amendments.
