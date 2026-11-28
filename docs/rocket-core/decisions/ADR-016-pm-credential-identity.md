# ADR-016 — Core gets its own PM integration identity

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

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
