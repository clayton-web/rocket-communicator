# 5. Proposed database entities

§9 allows identifiers, snapshots, and caches with provenance. It does not allow a second property or task database. ADR-005, ADR-013.

**Treatment:** schemas below are foundational contract only now. Tables and migrations are defer until stage 1 is authorized and ADR-015 is done. Phase 0 code may use TypeScript types with no Prisma model.

## Minimum records for stage 1

| Record              | Purpose                        | Required columns                                                                            |
| ------------------- | ------------------------------ | ------------------------------------------------------------------------------------------- |
| `OrganizationScope` | Tenant boundary                | id, display name                                                                            |
| `Actor`             | Person the grant applies to    | id, organization id, external subject                                                       |
| `Conversation`      | Multi-turn container (§11)     | id, organization id, actor id                                                               |
| `Turn`              | One utterance or UI command    | id, conversation id, structured interpretation ids, created at. No durable raw capture body |
| `Case`              | Cross-app unit of work         | id, organization id, conversation id, communicator task id nullable                         |
| `EntityRef`         | Pointer                        | organization id, origin app, kind, external id. Unique on that tuple                        |
| `EntityLink`        | Confirmed association          | case id, entity ref id, actor id, confirmed at                                              |
| `Command`           | One capability call            | idempotency key, request hash, status from §19, external id                                 |
| `Approval`          | The confirm                    | command id, payload hash, actor id, decided at                                              |
| `AuditRecord`       | Append-only coordination audit | organization id, actor id, action, command id, request id                                   |

## Present in the contract, not in the first migration

| Record                                        | Why it waits                                                                                                                        | Treatment                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `MemoryRecord` and provenance fields from §14 | Stage 1 can keep working context on `Turn` and `Case`. Durable preference and research rows need the low-risk allow-list (ADR-007). | Defer tables. Contract now.    |
| `WorkflowInstance` / `WorkflowStep`           | Stage 1 is one confirm flow. The status enum is still the contract (§19).                                                           | Foundational contract only now |
| `ScheduleIntent`                              | Stage 1 records a requested follow-up only if ADR-009 is approved. No send.                                                         | Foundational contract only now |
| Display cache                                 | Label, fetched at, source version. Invalidated when the source version changes.                                                     | Defer until a screen needs it  |

## Explicitly excluded

Property, tenancy, maintenance, task, suggestion, Gmail token, recipient capability secret, inspection photo. Those stay in the owning app (deliverable 6).
