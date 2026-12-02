# ADR-020 — Core persistence in a separate database schema

| Field    | Value                                                       |
| -------- | ----------------------------------------------------------- |
| Date     | 2026-11-28                                                  |
| Status   | Modified — direction approved, implementation deferred      |
| Approval | Phase 0 documents the contract. No migration is authorized. |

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
