# ADR-002 — Communicator remains the task system of record for stages 1–3

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §9 says application-specific tasks stay with their owning application, and Core owns coordination. Communicator law already makes `Task` canonical (`docs/PROJECT_CONSTITUTION.md` § One canonical domain; `packages/db/prisma/schema.prisma` model `Task`).

## Alternatives

1. Core creates a second task table and the communicator displays it.
2. Stage 1 calls the existing communicator accept path. Core stores the task id on a case.
3. Stop creating communicator tasks and only store cases in Core.

## Recommended approach

Alternative 2. `POST /api/v1/manual-captures` and the existing approve path remain the writers. Core stores `communicatorTaskId` and entity links.

## Rationale

A second task table duplicates a working system and conflicts with "evolve, do not duplicate" (`docs/ARCHITECTURE.md` § Ownership and reuse map). Alternative 3 throws away production capture, which master document §33 says to preserve.

## Dependencies

A server-to-server way to call Owner HTTP. That credential does not exist today (`docs/SECURITY_AND_PRIVACY.md` § Owner authentication).

## Consequences

Android can keep its task screens. Core does not become the task database in the first three stages. Moving task ownership later is a separate decision.
