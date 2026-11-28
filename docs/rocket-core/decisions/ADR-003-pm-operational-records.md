# ADR-003 — PM dashboard owns property, tenant, and maintenance records

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §9 assigns property, tenant, and owner records to Rocket PM, and maintenance requests to the designated maintenance system. The public PM dashboard already stores `Property`, `Unit`, `Tenancy`, `TenancyContact`, and `MaintenanceRequest` (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`).

## Alternatives

1. Copy those tables into Core.
2. Treat the public PM dashboard as the designated system for stages 1–3. Core stores ids only.
3. Wait for a new "Rocket PM" service before any property link.

## Recommended approach

Alternative 2. There is no separate maintenance application in the repositories reviewed. `MaintenanceRequest` in the PM dashboard is the designated maintenance record until a later split.

## Rationale

Alternative 1 duplicates the operational database. Alternative 3 blocks the accepted milestones on an application that does not exist. The PM stub that points the other way is ADR-011.

## Dependencies

ADR-016 before a live call. ADR-017 before a production call. ADR-010 before stage 3 writes.

## Consequences

PM schema changes stay in the PM repository. Core cannot invent an owner entity: PM has contact fields on `Property`, not an Owner model (`clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md` § Known v1 limitations).
