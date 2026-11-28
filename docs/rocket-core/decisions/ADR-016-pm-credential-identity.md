# ADR-016 — Core gets its own PM integration identity

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved in principle — subject to text verification                                                                                  |
| Approval | Batch ruling. Not unconditional approval of unread text. Text checked against the master document and the eight verification bullets. |

## Problem

The PM context credential model allows only `IntegrationApp.ROCKET_COMMUNICATOR` and only `PM_CONTEXT_READ` (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`). The communicator does not call the route (finding 2).

## Alternatives

1. Reuse a communicator production token from the Core module.
2. Add a Core application value, or a clearly named successor, and issue a development credential to the staging host only.
3. Call the route with a staff browser session.

## Recommended approach

Alternative 2 when the first live read is authorized. Until then, contract tests use a fake adapter.

## Rationale

A Core process is a different trust boundary from the communicator phone session. Alternative 1 hides which system called PM. Alternative 3 puts a human session on a server.

## Dependencies

ADR-017 for production. PM review of the enum change.

## Consequences

Read and write scopes stay separate. A read credential cannot create a maintenance request (ADR-010).

## Text verification

Checked against master document §§4–22 and Phase 0 rulings §2. No conflicting data ownership, no unauthorized implementation scope, no permanent restriction created from an MVP limit, no weakened approval rule, and no new infrastructure were found in this record. Deferred work stays labeled deferred. No unreported consequential decision was found that is outside the summarized agreement already covered by the batch ruling.
