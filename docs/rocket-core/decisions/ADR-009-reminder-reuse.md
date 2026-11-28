# ADR-009 — Reuse reminder rules; do not enable delivery; do not share reminder tables

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §20 says Core should own scheduling of Core-managed reminders, the clients should present notifications, and the communicator implementation must be audited before reuse, migration, adaptation, or replacement.

## Alternatives

1. Enable `ENABLE_REMINDER_DELIVERY` and point Core workflows at `TaskReminderSchedule`.
2. Adapt the proven rules (local calendar time, server-derived occurrence identity, ambiguous outcomes, flag before transport) into a Core schedule contract. Leave communicator delivery off. Do not insert Core rows into the communicator reminder tables.
3. Build a new scheduler and discard the communicator engines.

## Recommended approach

Alternative 2. Details and evidence are in [deliverable 12](../deliverables/12-reminders-notifications.md). Stage 1 may record a requested follow-up on the case. It does not send mail.

## Rationale

The engines are deployed and tested, and delivery is off (`docs/DEPLOYMENT.md` § Current production state). The tables are task-scoped and recipient-oriented (`docs/ARCHITECTURE.md` § Reminder and notification architecture). Using them as a general workflow engine would mix two products. Rebuilding the calendar rules would repeat expensive lessons. Enabling delivery is a production action this work does not authorize.

## Dependencies

None for the contract. A later ADR before any send. Communicator product law still forbids a second reminder engine inside the communicator (`docs/ARCHITECTURE.md` § Ownership and reuse map). Core-managed reminders are a different record, owned by Core (§9), and must not be implemented by secretly adding that second engine.

## Consequences

"Remind me tomorrow" in stage 1 creates a Core schedule intent only if ADR-009 is approved and the task system confirms the task. No Gmail send is included. Notification presentation stays a client concern (§20).
