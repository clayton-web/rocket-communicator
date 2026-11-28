# ADR-010 — Maintenance creation needs a new scoped, idempotent command

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved in principle — subject to text verification                                                                                  |
| Approval | Batch ruling. Not unconditional approval of unread text. Text checked against the master document and the eight verification bullets. |

## Problem

Stage 3 creates a maintenance request only after approval (master document §28). The PM context API is read-only and says future writes need their own scopes and idempotency (`clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md` § Maintenance boundary). The existing create route is public `POST /api/maintenance`, with no idempotency key (`app/api/maintenance/route.ts`, `lib/maintenance/maintenance.service.ts`).

## Alternatives

1. Call `POST /api/maintenance` from Core.
2. Add a credentialed command in the PM app: organization taken from the credential, tenancy checked server-side, idempotency key stored with the insert, audit fails closed.
3. Delay stage 3 until a separate maintenance product exists.

## Recommended approach

Alternative 2, built in the PM repository when stage 3 is authorized. Do not bind the capability id to the public route.

## Rationale

The public route is a tenant intake, defaults an organization slug, and can duplicate on retry. Alternative 3 blocks an accepted milestone on a product split that is not required (§4: the list of applications does not require separate deploys).

## Dependencies

ADR-003, ADR-008, ADR-016, ADR-017, and the production safeguards in deliverable 16.

## Consequences

Stage 3 is a PM change plus a Core caller. Partial failure is reported; Core does not claim success without the PM id (§19).

## Text verification

Checked against master document §§4–22 and Phase 0 rulings §2. No conflicting data ownership, no unauthorized implementation scope, no permanent restriction created from an MVP limit, no weakened approval rule, and no new infrastructure were found in this record. Deferred work stays labeled deferred. No unreported consequential decision was found that is outside the summarized agreement already covered by the batch ruling.
