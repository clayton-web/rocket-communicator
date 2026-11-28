# ADR-001 — Logical Core module before a separate service

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Rocket Core must be logically independent and must not become permanently embedded in the communicator or the PM dashboard (master document §4, §5). A separate service on day one also conflicts with §5, which prefers a modular monolith until security, scale, reliability, or operations justify a split.

## Alternatives

1. New repository and new Vercel project before any code.
2. A pure module inside this repository, with no production routes until safeguards exist, and an extraction boundary that forbids permanent embedding.
3. Fold Core into `apps/web` route handlers with no module boundary.

## Recommended approach

Alternative 2. The first code slice, after this ADR is approved, adds a package whose domain code performs no I/O and whose adapters are the only path to communicator or PM HTTP. Production route registration and database migrations stay out until ADR-015 is done.

## Rationale

The communicator already deploys from `main` (see [47-current-state-verification.md](../47-current-state-verification.md), finding 5). A new service avoids that coupling later. It is not required to write the contracts. Alternative 3 would embed Core permanently.

## Dependencies

ADR-015 before routes or migrations. ADR-002 and ADR-003 for what the module is forbidden to store.

## Consequences

Stage 1 can ship inside the communicator repository without a second hosting bill. Extraction remains a later decision, not a rewrite, only if the package boundary is kept. Putting routes on `main` before branch protection would ship them to production.
