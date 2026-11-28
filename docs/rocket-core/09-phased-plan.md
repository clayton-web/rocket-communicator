# 9. Phased implementation plan

**Proposed sequence. Not scheduled, and not authorized to start.** Each stage ends in a review. The next stage does not start because the calendar moved. It starts because the acceptance criteria below were met and the owner said to continue.

The three accepted milestones are stages 1–3. Stage 0 is this document set. Later stages are named so they are not accidentally built inside stage 1.

## Stage 0 — Review

**Work:** this folder. No application change.

**Acceptance:**

- The owner has answered the blocking items in [10-decisions-for-approval.md](10-decisions-for-approval.md), or has explicitly deferred a stage that depends on them.
- Any conflict that stage 1 would touch has an Approved communicator decision if it changes product law, or stage 1 is reshaped so it does not touch that law.

**Depends on:** nothing in code.

## Stage 1 — Property-linked task capture

**Outcome:** From the personal Android shell, the owner can capture a piece of work, see zero or more task proposals, see property candidates from the PM dashboard, confirm a candidate, and accept a communicator Task. The task row is created only in the communicator. The link row is created only in Core. No maintenance request is created.

**In scope:**

- Core service with its own database and the entities required for conversation, case, entity ref, entity candidate, entity link, command, and audit.
- Client profile `personal-android` only.
- Capabilities `communicator.capture.interpret`, `communicator.suggestion.accept`, and `pm.context.resolve`.
- Grants at `draft` for interpret and `approved-execution` for accept. The context read is level `read`.
- Honour PM's auto-link policy only if approval item A5 is yes. Otherwise every candidate waits for a tap.
- Staging rehearsal against a PM `DEVELOPMENT` credential.

**Out of scope:**

- Commercial PWA UI, unless A1 says this shell is required in stage 1.
- Maintenance reads or writes.
- Memory that changes interpretation.
- Reminder changes.
- Inspection.
- Editing the PM "Rocket Core" stub. That stub is a conflict to remove later in the PM repo, not a stage 1 dependency.

**Acceptance:**

- A capture with no actionable work creates no Task and no EntityLink, and the screen says so.
- A capture that proposes a task and resolves one eligible property creates neither row until the owner confirms the link and accepts the task. Order: link confirmation and task acceptance are separate confirms.
- Replaying the interpret call uses the communicator's idempotency key and does not create a second suggestion set (`packages/db/prisma/schema.prisma` model `InterpretationRun`).
- A PM `401` or timeout leaves the task proposal usable without a property link, and the case shows the resolution as failed, not as a guessed property.
- A request that only has a phone number does not produce a candidate (`docs/pm-context-integration.md` § Unsupported signals).
- Core's database has no `Property` or `Task` table.
- Communicator production flags are unchanged.
- Raw capture text is not stored in Core, consistent with `docs/DATA_RETENTION.md`.

**Product-law note:** Calling the existing interpret and accept routes preserves the canonical loop (`docs/PROJECT_CONSTITUTION.md` § Owner authority). Introducing the Core service still needs the documented-need decision (A3) before the repository exists.

## Stage 2 — Read-only PM intelligence

**Outcome:** With a confirmed link, the owner can ask what is going on at that property and receive an answer built from PM reads. The answer cites record ids. Nothing is written to PM.

**In scope:**

- New PM read capabilities, designed in the PM repo, for the facts stage 2 needs. The v1 context route does not include maintenance (`docs/pm-context-integration.md` § Maintenance boundary), so "open maintenance" requires a new read scope, not a silent extension of v1.
- Core software retrieves, then optionally asks the model to summarize the retrieved rows.
- The summary is not written to `MemoryRecord` unless the owner pins it, and a pin is still dormant with respect to interpretation (A6).

**Out of scope:**

- Creating or patching maintenance requests.
- Drafting emails to tenants.
- Buildium balances.
- Any autonomous action.

**Acceptance:**

- Every factual sentence in the answer maps to a field on a row the read capability returned. A missing field is shown as missing.
- The model is not called if the read failed.
- Organization mismatch returns the same generic unauthorized result the context route already uses, and Core shows a failure rather than another organization's data.
- A rehearsal with the write flag absent performs no insert into `MaintenanceRequest`.
- PM production write scopes are still absent.

## Stage 3 — Approved maintenance request creation

**Outcome:** The owner can confirm a specific maintenance payload and Core asks PM to create one `MaintenanceRequest`. PM owns the row. A second click does not create a second row.

**In scope:**

- PM command endpoint and a new scope, in the PM repo, with idempotency stored beside the insert.
- Core operation `pm.maintenance.create` at `approved-write`.
- The gates in [08-security-safeguards.md](08-security-safeguards.md), including a staging rehearsal and a production flag that defaults off.
- Input is the tenancy id from a confirmed `EntityLink`, plus title, description, trade, and urgency. Property and unit ids are taken from the tenancy inside PM, which is what `createMaintenanceFromPublicIntake` already does for the public route, and the new route should keep that rule: the client does not supply property ids (`lib/maintenance/maintenance.service.ts`).
- Source value is a new enum value such as `rocket_core`, not `tenant_portal`. That enum change is PM work (`prisma/schema.prisma` enum `MaintenanceRequestSource`).

**Out of scope:**

- Dispatch, vendor assignment, owner-approval workflow inside PM, invoices.
- Autonomous creation.
- Calling `POST /api/maintenance`.

**Acceptance:**

- No Core request creates a PM row without `POST /v1/commands/{id}/confirm` for the same hash.
- Replay of the same key returns the same `MaintenanceRequest.id`.
- A timeout rehearsal ends `ambiguous` and reconciles to one row.
- A read-only credential cannot create.
- The public intake route still behaves as it does today for its existing callers.
- Production remains on the safe flag until the owner accepts the staging evidence.
- Communicator reminder flags are not turned on as a side effect.

## Later stages, not part of the accepted milestones

These are listed so stage 1 does not grow them.

| Stage                                  | Intent                                                                                 | Why it waits                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 4. Commercial PWA shell                | Online client on the same Core API, without Android device capture                     | A1, and no requirement to block property linking on a second UI                                               |
| 5. Memory that can be shown and pinned | Confirmed preferences and procedure records, still excluded from the first-pass prompt | A6 and A7. AI law currently forbids personalization                                                           |
| 6. More entity kinds                   | Listing, document, inspection summary, buyer                                           | Each kind needs a real read capability. Several do not exist. PM has no owner entity and no contractor entity |
| 7. Authorized autonomous execution     | A bounded policy for one low-risk operation                                            | A8. Not a maintenance create, and not a reminder send, under current AI law                                   |
| 8. Inspection read capability          | Finalized inspection summary on a case                                                 | Inspection schema was not verified at table level, and offline drafts must not depend on Core                 |

## Dependencies

| Dependency                                                                       | Blocks                                             | Verified state                                                                                                       |
| -------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| PM context credential issued to Core's identity                                  | Stage 1 live calls                                 | Enum allows only `ROCKET_COMMUNICATOR` (`prisma/schema.prisma`)                                                      |
| Communicator machine credential, or a documented way for Core to call Owner HTTP | Stage 1 interpret and accept                       | Owner HTTP expects the Owner session (`docs/SECURITY_AND_PRIVACY.md`). A server-to-server caller is not that session |
| PM read scope for maintenance and tenancy detail                                 | Stage 2 if the questions need more than v1 context | v1 excludes maintenance on purpose                                                                                   |
| PM write endpoint with idempotency                                               | Stage 3                                            | Absent                                                                                                               |
| Constitution decision for a second service                                       | Stage 1 repository                                 | Principle 7 (`docs/PROJECT_CONSTITUTION.md`)                                                                         |
| Named Core staging project                                                       | Any production flag                                | Not created                                                                                                          |
| Certainty about which Git repo deploys to Vercel `rocket-pm-dashboard-app`       | Stage 1 calls against "production PM"              | Unverified. Stage 1 can still target an explicitly chosen non-production PM database                                 |

## Suggested build order inside a stage

Documentation and the app that owns the record change first. For stage 3 that means the PM command contract is reviewed in the PM repository before Core calls it. Communicator product law, if it must change, is amended before Core code relies on the change (`docs/ENGINEERING_WORKFLOW.md` § Design and documentation sequencing). This folder does not perform those amendments.

## Non-goals for the whole plan

- Replacing Gmail, Messages, or the phone (`docs/PROJECT_CONSTITUTION.md` § Non-goals).
- A CRM inside Core.
- Merging the communicator and PM databases.
- A microservice per module.
- Silent task creation or silent maintenance creation.
- Using inspection's offline store as a Core cache.
