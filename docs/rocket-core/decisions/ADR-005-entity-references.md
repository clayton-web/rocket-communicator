# ADR-005 — Entity links store authoritative ids, not copied business rows

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Stage 1 associates a task with a property, and §10 requires the same mechanism to extend to units, tenants, owners, listings, contractors, documents, inspections, and other entities.

## Alternatives

1. Add `propertyId` only on the communicator `Task`.
2. A generalized `EntityRef` of `(originApp, kind, externalId)` plus a confirmed link, with an optional display label, fetch time, and source version.
3. Periodic full sync of PM rows into Core.

## Recommended approach

Alternative 2. Kinds are an open enumeration. Stage 1 uses only kinds the PM context API can return.

## Rationale

Alternative 1 cannot represent a conversation linked to a property and a tenancy without another schema change. Alternative 3 duplicates the PM database, which §9 forbids. Cached labels are allowed when they carry provenance and can be invalidated (§9).

## Dependencies

ADR-003. ADR-014 for when a link may be confirmed.

## Consequences

The first schema, when authorized, includes the reference and the link, not a property table. Later kinds do not require a new table.
