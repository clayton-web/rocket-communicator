# ADR-020 — Core persistence in a separate database schema

| Field    | Value                                                                                                                 |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                            |
| Status   | Modified — direction approved; first tables allowed and placement deviation recorded by AM-2 (WP-RC-A′)               |
| Approval | Phase 0 documented the contract. A migration needs an owner work-package authorization; AM-2 allows the first tables. |

## Direction

Initial Core rows live in a separate PostgreSQL schema inside the existing communicator database. That is a namespace. It is not a security boundary. Privileges and application checks still apply. Unrestricted cross-schema SQL that bypasses capability contracts is forbidden.

## Ownership

| Topic                             | Owner                                                                                                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema meaning and allowed tables | Rocket Core architecture, recorded here before any migration                                                                                                                  |
| Migration files                   | A later Core migration set, reviewed on its own, not mixed into an unrelated communicator migration                                                                           |
| Application role                  | A role that can use the Core schema only for Core repositories. Communicator repositories do not gain blanket access, and Core domain code does not query communicator tables |
| Organization isolation            | Every Core row carries `organizationId` (ADR-013). Queries include it                                                                                                         |
| Backup and recovery               | Same database backup as the communicator until extraction. A restore brings both schemas. Document that coupling. Extraction later must include a data-move plan              |
| Authoritative business rows       | Stay in their apps (ADR-002, ADR-003). This schema holds coordination, references, workflow, approvals, execution records, audit, and memory when those tables are approved   |
| Extraction                        | The schema boundary is the extraction seam. Moving to another database later must not require rewriting domain rules                                                          |

## Not created now

Conversation, entity reference, workflow, approval, capability execution, audit, and memory tables are listed so the location is known. Stage 1 persistence, when separately approved, creates only the minimum of these that Stage 1 needs. Phase 0G uses types and tests without a migration.

## AM-2 — Allowed tables, placement and measurement classes (WP-RC-A′; director ruling t184u R1, R2)

### Placement: explicit deviation from the Direction section

This amendment supersedes the first sentence of the Direction section for the tables listed below only. The Core tables are named with the prefix `core_` and live in the existing PostgreSQL schema of the communicator database. They are not in a separate PostgreSQL schema. Prisma `multiSchema` is not used, and no existing model, column, constraint, index or migration is changed to achieve schema separation.

Reason: a separate schema would require schema mapping on every existing model, a wide change to working business models, and it would add no security boundary, because the Direction section already states that a schema is a namespace and not a security boundary.

The `core_` prefix is naming for logical ownership only. It is **not** security isolation, access control or a data boundary. Wherever the Rocket Core documents say "Core schema", they mean the set of `core_*` tables.

### Conditions that stay in force

1. Every Core row carries `organizationId` (ADR-013), and every Core query includes it.
2. No foreign key, relation or SQL join exists between a `core_*` table and a communicator table. References to business records are stored as plain identifiers (ADR-005). Core domain code never reads communicator tables directly (ADR-019).
3. Only Core repositories (`packages/db/src/core`) read or write `core_*` tables. Communicator repositories do not gain access to them. A test enforces this boundary.
4. The Core migration is one new, additive migration directory, reviewed on its own, not mixed into a communicator migration. It changes no existing table.
5. Merging a migration file is not a database change. In WP-RC-A′ the migration is applied only to disposable local databases. Applying it to any shared or production database is a separate shared-database action under its own owner authorization.
6. The Core-only database role (U-3) is **not** created or changed by this amendment and by WP-RC-A′. Until a role and grants are separately authorized, isolation of Core data rests on the repository boundary, `organizationId` filtering and the test in condition 3. This is a recorded residual risk, not a security boundary.
7. No raw instruction text column exists. Instructions are stored as derived descriptions only.
8. Extraction stays possible: the prefix and the absence of foreign keys keep the Core tables movable to another schema or database later. That move is a separate decision with a data-move plan. Backup and recovery remain shared with the communicator database, as the Ownership section states.

### Allowed tables (milestone A)

- `core_request`: id, organizationId, actorId, source, derived description, workflow id and version, status, timestamps, parent id.
- `core_execution`: id, requestId, organizationId, method (WP-RC-A′ allows `browser-deterministic` only), engine, status, attempt, isRetry, startedAt, completedAt, durationMs, outcome kind, verification reference, error class.
- `core_usage_record`: id, executionId, organizationId, kind, quantity (nullable), unit, cost amount (nullable), currency, pricing version, measurement class.
- `core_audit_event`: id, organizationId, actorKind, ownerId, action, outcome, requestId, executionId, correlationId, note (at most 2000 characters, never raw instruction text or page content), recordedAt. It reuses the field pattern of `AuditEvent`, with plain string columns validated in code. It does not reuse or alter the existing `AuditEvent` model or its enums.

Status values allowed in WP-RC-A′ for `core_request.status` and `core_execution.status`: `pending`, `running`, `completed`, `failed`, `cancelled`, `outcome_uncertain`. They are a subset of the lifecycle in `strategy/TASK_HISTORY_TELEMETRY_REPORTING.md` §2. `awaiting_clarification` and `awaiting_approval` are added by the amendment of the work package that first uses them. Later coordinator phases are not persisted status values.

Approval-binding tables are added by a later amendment, with WP-AGENT-1.

### Measurement classes (`measurementClass`)

A measurement class is set for every value in `core_usage_record`, per field group. Allowed values and their definitions:

- **Provider-reported**: a measurement supplied directly by the provider, for example the usage object in a provider response.
- **Calculated**: a value derived from measured usage and documented pricing. A calculated value is never represented as a provider-confirmed charge. Reports label it "calculated" and never "billed", "charged" or "actual charge".
- **Estimated**: a value that depends on assumptions or on incomplete measurements.
- **Unavailable**: a measurement that cannot reliably be established. It is stored as NULL, never as 0. Reports show "n/a" and count the records with missing data.

Rules:

1. Reports distinguish actual usage (provider-reported), calculated costs, estimates and unavailable measurements, and state the classes they mixed.
2. Compatibility with `strategy/TASK_HISTORY_TELEMETRY_REPORTING.md` §3: its "reported" is Provider-reported. Its "estimated" is Calculated where the value is derived from measured usage and a documented pricing basis, and Estimated where it depends on assumptions or incomplete measurements. Its "allocated" (shared infrastructure cost) is not accepted as a value by this amendment and is not used in WP-RC-A′. A later amendment may add it.
3. In WP-RC-A′: browser seconds come from Core's own start and stop timestamps and are Estimated. Steps are recorded as measured counts on the execution. A deterministic execution has no AI step, so its token fields are NULL with class Unavailable and the report shows "n/a (deterministic)". Cost is NULL with class Unavailable, because no documented pricing basis applies to a local synthetic run.

## AM-14 — Approval pause, spend commitments, and execution context (WP-AGENT-1 S1)

This amendment is appended. The text above is unchanged.

WP-AGENT-1 S1 adds `awaiting_approval` to the status checks on `core_request` and `core_execution`, and `browser-ai` to the execution method check. It adds `core_approval` for one bound approval: actor, organization, expiry, permissions hash, action hash, and the material target (origin, path, selector, element identity, accessible name, form action, form method, and payload hash). The summary is a derived phrase, not page text.

Spend commitments reuse `core_usage_record`. Nullable columns record commitment state (`outstanding`, `settled`, `released`, `uncertain`) and the call sequence and class that make a reservation idempotent. There is no new spend table. A settled or reconciled call keeps that upper bound on a `reservation` row: `cost_amount` is the reserved amount, `quantity` is the call sequence, and `call_sequence` is null so the row does not collide with the commitment.

Nullable columns on `core_execution` record model provider and model id, a context digest, a reference manifest (`context_refs`: ids, revisions, pins, homes, and the source base; no instruction text), and continuation ownership. No raw instruction text column is added. AM-2 conditions 2, 6, and 7 stay in force. This amendment does not create the Core-only database role and does not authorize hosted execution.
