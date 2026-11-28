# ADR-003 — PM dashboard owns property, tenant, and maintenance records

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved in principle — subject to text verification                                                                                  |
| Approval | Batch ruling. Not unconditional approval of unread text. Text checked against the master document and the eight verification bullets. |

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

## Text verification

Checked against master document §§4–22 and Phase 0 rulings §2. No conflicting data ownership, no unauthorized implementation scope, no permanent restriction created from an MVP limit, no weakened approval rule, and no new infrastructure were found in this record. Deferred work stays labeled deferred. No unreported consequential decision was found that is outside the summarized agreement already covered by the batch ruling.
