# ADR-001 — Logical Core module before a separate service

| Field    | Value                                                          |
| -------- | -------------------------------------------------------------- |
| Date     | 2026-11-28                                                     |
| Status   | Approved — Phase 0 basis (D1)                                  |
| Approval | Approved with conditions. Not an implementation authorization. |

## Problem

Rocket Core must be logically independent and must not become permanently embedded in the communicator or the PM dashboard (master document §4, §5). A separate service on day one also conflicts with §5, which prefers a modular monolith until security, scale, reliability, or operations justify a split.

## Alternatives

1. New repository and new Vercel project before any code.
2. A pure module inside this repository, with no production routes until safeguards exist, and an extraction boundary that forbids permanent embedding.
3. Fold Core into `apps/web` route handlers with no module boundary.

## Ruling (D1): APPROVE

The initial module is `packages/rocket-core` inside the communicator repository. It is a domain and contract foundation, not an operational backend.

Conditions:

- Core does not depend on communicator UI, Android, or PWA code.
- Application access goes through capability contracts and adapters.
- Communicator persistence and transport stay outside the Core domain layer.
- Core does not import application database implementations.
- Dependency direction is documented and enforced by an automated import check.
- The module stays extractable into a service later.
- The first implementation has no production routes, database migrations, or AI model calls.

## Recommended approach

Alternative 2, under those conditions. Routes, migrations, and model calls stay out of the module until a later authorization. Deployment containment (ADR-015) still comes before any merge that could ship the module.

## Rationale

The communicator already deploys from `main` (see [47-current-state-verification.md](../47-current-state-verification.md), finding 5). A new service avoids that coupling later. It is not required to write the contracts. Alternative 3 would embed Core permanently.

## Dependencies

ADR-015 before routes or migrations. ADR-002 and ADR-003 for what the module is forbidden to store.

## Consequences

Stage 1 can ship inside the communicator repository without a second hosting bill. Extraction remains a later decision, not a rewrite, only if the package boundary is kept. Putting routes on `main` before branch protection would ship them to production.
