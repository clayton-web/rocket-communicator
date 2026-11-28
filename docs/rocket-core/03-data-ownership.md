# 3. Database entities and source-of-truth ownership

**Proposed schema for Core. Verified schemas for the apps.** No migration is authorized.

## Rule

The app that creates a business record remains the only writer of that record. Core stores the id, the kind, and coordination around it. A display cache in Core is a label for the screen, with a fetch time, and is discarded when the source says it changed. Rent, balances, inspection answers, message bodies, and maintenance status are not copied into Core as columns.

This rejects the PM stub that imagined Core as the store for properties, people, and leases (`clayton-web/rocket-pm-dashboard/lib/integrations/rocket-core/client.ts`).

## Verified systems of record

### Communicator (`packages/db/prisma/schema.prisma`)

Single organization id on rows, supplied from the environment, not an `Organization` table (`docs/ARCHITECTURE.md` data-model notes match the schema: `organizationId` string fields, no organization model).

| Model                                                                                   | Business meaning                                             | Stays here                                                  |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| `Task`                                                                                  | Canonical work item                                          | Yes                                                         |
| `TaskSuggestion`, `TaskSuggestionRevision`, `TaskSuggestionResponsibilitySelection`     | Proposals and acceptance evidence                            | Yes                                                         |
| `Recipient`, `TaskAssignment`, `TaskCapability`, `HandoffAttempt`                       | External people, assignment, bearer links, delivery attempts | Yes                                                         |
| `TaskReminderSchedule`, `ReminderDeliveryAttempt`                                       | Task follow-through schedule and occurrence outcomes         | Yes                                                         |
| `OwnerNotificationIntent`, `OwnerNotificationAttempt`                                   | Owner event mail                                             | Yes                                                         |
| `CommunicationEvent`, `TemporaryCommunicationExcerpt`, Gmail credential and sync models | Minimized communication ingest                               | Yes. Excerpts stay temporary (`docs/DATA_RETENTION.md`)     |
| `InterpretationRun`                                                                     | Completed interpretation occurrences                         | Yes, while interpretation remains a communicator capability |
| `AuditEvent`                                                                            | Communicator audit                                           | Yes                                                         |
| `TaskNote`                                                                              | Notes on a task                                              | Yes                                                         |

There is no property, tenancy, or maintenance table. `Recipient.relationshipLabel` is a label, not a tenant record (schema comment on `Recipient`).

### PM dashboard (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`)

Organization-scoped. Models verified by name in that file include `Organization`, `User`, `Property`, `Unit`, `RentalListing`, `Tenancy`, `TenancyContact`, `Prospect`, `Showing`, `Application`, `Document`, `MaintenanceRequest`, `MaintenanceAttachment`, `AiKnowledgeSource`, `IntegrationCredential`, `BuildiumConnection`, `BackgroundJob`, `AuditLog`, `ActivityLog`, `EmailThread`, `EmailMessage`.

`MaintenanceRequest` requires `propertyId`, `unitId`, and `tenancyId`. Status, trade, and urgency are enums on that model. `legacySupabaseId` records a one-time import key. There is no idempotency column on the model.

`Property.ownerEmail` and `ownerPhone` are contact strings. There is no Owner entity (`docs/pm-context-integration.md` § Known v1 limitations).

The private `rocket-pm-dashboard-app` schema at `754c5d83` stops at users, organizations, email, and AI drafts. It is not the source of truth for properties.

### Inspection

**Verified at the architecture level only.** Drafts are per-profile IndexedDB. Submitted and finalized inspections sync to that app's Supabase project (`clayton-web/rocket-inspection-app/docs/current-architecture.md`). **Unverified:** table names and column lists. Core must not be designed against an imagined inspection schema.

### Buildium

**Verified as an external accounting direction, not as a synced ledger in the schema reviewed.** `BuildiumConnection` exists. The plan says Buildium is the accounting source of truth and operational tenancy data stays separate (`docs/buildium-integration-plan.md`). The HTTP client defaults to read-only (`lib/integrations/buildium/config.ts`).

## Proposed Core entities

All of the following are new. They live only in the Core database.

### Identity and clients

| Entity          | Purpose                                       | Notes                                                                                                                                                                          |
| --------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TenantScope`   | The boundary for commercial data              | One row per PM organization Core is allowed to see. Personal use may be a single scope flagged `personal`. How this maps to communicator `organizationId` is approval item A2. |
| `Actor`         | A person or service Core will hold grants for | External ids: communicator Owner subject, PM user id, or a service principal. Core does not store passwords.                                                                   |
| `ClientProfile` | `personal-android` or `commercial-pwa`        | Feature flags for the shell, not a second permission system.                                                                                                                   |
| `Session`       | A conversation login                          | Short-lived. Not the communicator's Supabase session and not a recipient capability token.                                                                                     |

### Conversation and memory

| Entity           | Purpose                                                                   | Retention intent                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `Conversation`   | One working thread with an actor and a scope                              | Durable index. Raw provider payloads are not stored.                                                                                            |
| `Turn`           | One utterance or UI command, plus the structured interpretation Core kept | Working context. Expires on a stated policy. Raw message bodies from Gmail or SMS are not copied here; those stay under communicator retention. |
| `MemoryRecord`   | A durable item with a kind and a validation state                         | Kinds: `preference`, `org_knowledge_ref`, `procedure`, `research`, `case_note`. See [06-memory.md](06-memory.md).                               |
| `MemoryEvidence` | Why the record exists                                                     | Actor, time, source turn id or source capability call. No raw email body.                                                                       |

`org_knowledge_ref` stores the PM `AiKnowledgeSource` id and a content hash observed at confirmation time. The text remains in PM.

### Entity resolution

| Entity            | Purpose                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EntityRef`       | `(originApp, kind, externalId, tenantScope)`. Unique on that tuple. Optional `displayLabel`, `displayFetchedAt`, `sourceVersion`.                                       |
| `EntityCandidate` | A resolver result attached to a turn: the ref, match reason, confidence band from the origin app, and whether it was eligible to auto-link.                             |
| `EntityLink`      | A confirmed association between a Core `Case` or a communicator task id and an `EntityRef`. Confirmation actor and time are required. Absence of a link is not a guess. |

Confirmed links are coordination records. Deleting a property in PM does not cascade through Core's database. The next read returns not-found, and Core marks the ref `source_missing` without deleting the case history.

### Registry, commands, workflows

| Entity                 | Purpose                                                                                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CapabilityDefinition` | The registered operation. Schema in [04-integration-contract.md](04-integration-contract.md). Versioned. An app publishes; Core stores the accepted version.                                               |
| `AutonomyGrant`        | Actor, capability id, maximum level, scope, expiry, revoking actor.                                                                                                                                        |
| `Command`              | One invocation. Idempotency key unique per scope. Request hash. Status: `pending`, `awaiting_approval`, `submitted`, `succeeded`, `failed`, `ambiguous`, `rejected`. External id when the app returns one. |
| `Case`                 | The cross-app unit of work. Links turns, entity links, and commands. This is not a `Task`. A case may point at a communicator `Task` id.                                                                   |
| `WorkflowInstance`     | State machine for one case and one procedure version.                                                                                                                                                      |
| `WorkflowStep`         | A step: capability id, input snapshot, required autonomy, command id, status.                                                                                                                              |
| `ScheduleIntent`       | When a step should wake. Local date, timezone, generation. Unique on `(workflowStep, generation, localDate)` so a duplicate wake cannot double-fire.                                                       |
| `DeliveryRequest`      | The ask to a delivery capability. Separate row from `ScheduleIntent`. Outcome `succeeded`, `failed`, or `ambiguous`.                                                                                       |
| `AuditRecord`          | Append-only. Actor, scope, action, capability id, command id, result class, request id. No secrets, no raw message bodies, no capability tokens.                                                           |
| `Outbox`               | A command that must be retried or reconciled after a crash. The orchestrator drains it. This is a table in the Core database, not a separate queue product.                                                |

### What Core must not add

- A `Property`, `Unit`, `Tenancy`, or `MaintenanceRequest` table.
- A second `Task` or `TaskSuggestion` table.
- A copy of `AiKnowledgeSource` bodies.
- Gmail tokens, recipient capability token hashes, or PM integration secret hashes.
- Inspection photo blobs.

## Identity map for stage 1

| Real-world thing                                     | Source of truth id            | Core stores                                                                                         |
| ---------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------- |
| The work the owner accepted                          | Communicator `Task.id`        | `Case.communicatorTaskId`                                                                           |
| The building                                         | PM `Property.id`              | `EntityRef` plus a confirmed `EntityLink`                                                           |
| The unit and tenancy, when the resolver returns them | PM `Unit.id`, `Tenancy.id`    | Further `EntityLink` rows                                                                           |
| The maintenance job                                  | Does not exist yet in stage 1 | Nothing. Stage 3 stores `Command.externalId` = PM `MaintenanceRequest.id` after a successful create |

## Duplicate prevention

| Write                             | Verified mechanism today                                                                              | Proposed addition                                                                                                                                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Communicator interpretation retry | Unique `(organizationId, idempotencyKey)` on `InterpretationRun` (`packages/db/prisma/schema.prisma`) | Core passes the same key through when it calls the capability                                                                                                                                          |
| Reminder occurrence               | Unique schedule, generation, kind, and local day (`docs/ARCHITECTURE.md` § Structural rules)          | Unchanged. Core does not insert those rows                                                                                                                                                             |
| PM maintenance create             | **None found** on `POST /api/maintenance`                                                             | The new command endpoint requires `Idempotency-Key` and stores it in PM, in PM's database, because PM owns the business write. Core also stores the key on `Command` so a lost response replays safely |
| Entity link                       | n/a                                                                                                   | Unique `(caseId, entityRefId, linkRole)` so confirming twice does not create two links                                                                                                                 |

A business duplicate is different from a transport retry. Two approved maintenance requests on the same tenancy in one day can be legitimate. The idempotency key stops a retry from creating the second row. A separate PM rule may warn on similar open requests. That warning is PM logic, returned to Core as a field, and shown to the owner before the second approval. It must not be a silent drop.

## Failure recovery

Borrowed from the communicator reminder rules, applied to Core commands (`docs/ARCHITECTURE.md` § Structural rules):

- Persist `Command.status = submitted` before the outbound HTTP call.
- A timeout or an unparseable body becomes `ambiguous`.
- Ambiguous commands are reconciled by replaying the same idempotency key. They are not fired as a new command.
- If the app has no idempotent read-back, the step stops for a person. Core does not guess that the write happened.
- Schedule updates commit in a later transaction than the delivery outcome, so a crash cannot erase the fact that a send was attempted.

## Conflict

Communicator law says the application is the sole source of truth for tasks, reminder schedules, and owner-attention state (`docs/ARCHITECTURE.md` § Architecture principles, ownership boundaries). This proposal keeps that, for those records. It adds a Core database for records that do not exist today. That second database is allowed by the owner's source-of-truth rule only because it does not copy the others. It still conflicts with the "no duplicate databases without a documented need" principle until the owner accepts the need (approval item A3).
