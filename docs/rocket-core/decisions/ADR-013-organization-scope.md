# ADR-013 — Organization scope is on the first Core records

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §30 requires organization isolation from the start, even for a single user. The communicator has an `organizationId` string and no Organization table (`packages/db/prisma/schema.prisma`). PM rows belong to `Organization` (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`).

## Alternatives

1. Single global Core database with no scope column, add it later.
2. Every Core coordination row carries `organizationId` from the first migration. Personal use is one organization. Queries filter on it.
3. Separate databases per customer now.

## Recommended approach

Alternative 2. Personal memory is not organizational memory (§30). A row has a subject user as well as an organization when it is personal.

## Rationale

Alternative 1 is the redesign §30 exists to prevent. Alternative 3 is a physical split §5 does not justify.

## Dependencies

ADR-001 for where the schema lives. A mapping from the personal owner to one organization id, chosen by the owner.

## Consequences

Cross-organization reads require an explicit policy and do not exist in stages 1–3. Caches and model prompts are assembled inside one organization.
