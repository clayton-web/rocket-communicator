# Stage 1 scope — Android phone coordinator

**Draft — Pending Phase 0G Validation**

Planning draft only. Clayton authorized the original draft and this revision on 2026-12-01. Governing rulings, in order for this draft:

1. [rulings/PHASE_ANDROID_COORDINATOR_RULING.md](rulings/PHASE_ANDROID_COORDINATOR_RULING.md), stored byte for byte. Not edited by this revision.
2. [rulings/PHASE_STAGE1_SCOPE_RULING_VERBATIM.md](rulings/PHASE_STAGE1_SCOPE_RULING_VERBATIM.md) is the authoritative Stage 1 scope ruling. [rulings/PHASE_STAGE1_SCOPE_RULING.md](rulings/PHASE_STAGE1_SCOPE_RULING.md) is a non-authoritative condensed summary of that same ruling.
3. [rulings/PHASE_STAGE1_REVISED_SCOPE_RULING.md](rulings/PHASE_STAGE1_REVISED_SCOPE_RULING.md) accepts this document as the working scope and supersedes the earlier preference to extend the legacy approve route. See [rulings/README.md](rulings/README.md).

Nothing here is an implementation authorization, a merge authorization, a migration, or a production change. Wording is proposed or intended. It does not create a new architectural commitment. The final HTTP confirmation path is unresolved until the director reviews [STAGE1_APPROVAL_ENDPOINT_COMPATIBILITY_ASSESSMENT.md](STAGE1_APPROVAL_ENDPOINT_COMPATIBILITY_ASSESSMENT.md).

## 1. References

Verified against `docs/rocket-core/MASTER_ARCHITECTURE.md` and `docs/rocket-core/decisions/`. Section numbers are the numbered headings in the master document.

| Source                                                                    | What this draft uses it for                                                                                                            |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Master §4 Architectural Layers                                            | Interfaces, Core, integration, and specialized apps stay separate                                                                      |
| Master §5 Architectural Deployment Strategy                               | Modular monolith; no separate Core service for this stage                                                                              |
| Master §6 AI Usage Policy                                                 | Software first; AI only where deterministic software is not enough                                                                     |
| Master §7 AI Cost and Performance Controls                                | Measure, then set numbers. Do not invent a baseline                                                                                    |
| Master §9 Source-of-Truth Ownership                                       | Apps keep business records. Core does not become the task or property store                                                            |
| Master §10 Generalized Entity Resolution                                  | Exact match, alias, then clarification. An AI-produced identifier is never authoritative                                               |
| Master §11 Context Management                                             | Working context for the current case, not a new memory product                                                                         |
| Master §16 Permission-Based Autonomy and §17 Permission Scope             | Approval is for a specific action and its parameters                                                                                   |
| Master §19 Failure Recovery                                               | An uncertain outcome is reconciled before another business write                                                                       |
| Master §21 Reminder Capabilities                                          | A follow-up date is not delivery                                                                                                       |
| Master §22 Shared Backend Strategy                                        | One backend. Android may be the richer personal client                                                                                 |
| Master §23 Native Android Capabilities                                    | Richer native capabilities remain the longer direction. Stage 1 does not build them. The section is not edited                         |
| Master §24 Commercial PWA Capabilities                                    | Deferred. No commercial shell and no web coordinator in this stage                                                                     |
| Master §26 Stage 1: Context-Aware Task Capture                            | The milestone this draft narrows to property-linked task capture                                                                       |
| [ADR-001](decisions/ADR-001-logical-module-first.md)                      | Pure in-process module. No separate service on day one                                                                                 |
| [ADR-002](decisions/ADR-002-task-system-of-record.md)                     | Communicator `Task` stays the task system of record                                                                                    |
| [ADR-006](decisions/ADR-006-memory-versus-context-free-interpretation.md) | Q1: the first model call stays free of retrieved business context. Not reopened                                                        |
| [ADR-007](decisions/ADR-007-hybrid-memory-capture.md)                     | Hybrid memory stands. Stage 1 does not add long-term memory                                                                            |
| [ADR-008](decisions/ADR-008-autonomy-ceiling.md)                          | Stages 1–3 stop at approved execution                                                                                                  |
| [ADR-009](decisions/ADR-009-reminder-reuse.md)                            | Follow-up capture without delivery                                                                                                     |
| [ADR-012](decisions/ADR-012-shared-api-without-parity.md)                 | Q2: API tests may serve as the minimal internal client for backend validation. Not edited                                              |
| [ADR-014](decisions/ADR-014-no-silent-entity-commit.md)                   | Property confirmation is part of the action approval, and a separate question when the match is ambiguous                              |
| [ADR-018](decisions/ADR-018-timezone.md)                                  | `America/Vancouver` is the IANA zone for local intent. Not a fixed offset                                                              |
| [ADR-019](decisions/ADR-019-service-authentication.md)                    | In-process call still carries service principal, user, organization, and the approved payload                                          |
| [ADR-020](decisions/ADR-020-core-schema.md)                               | Q3: temporary coordination rows, if later authorized, stay inside the communicator database. No second database. No Phase 0G migration |

## 2. Proposed component boundaries

Intended split, matching the Android coordinator ruling section 4 and ADR-001.

| Part                            | Proposed responsibility                                                                                                                                                                                                                                                             | Not its job                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Existing Android app            | Presentation and interaction only: text entry, clarification, the proposal, approve or reject, the verified result, and a pending capture across process death                                                                                                                      | Interpretation, property authority, task writes, delivery, or a second approval engine                                 |
| Rocket Core                     | Proposed pure in-process module: deterministic interpretation where it is enough; a context-free model call only when it is not; decide when clarification is required; build a structured proposal from supplied results; apply deterministic approval policy to an explicit clock | Network, database, business writes, delivery, reading environment variables, remote config, or a feature-flag provider |
| Existing domain services        | Own business records and execution: authorized property lookup, task creation, any stored reminder record the product already supports, audit                                                                                                                                       | Becoming Core, or being bypassed by the phone                                                                          |
| Surrounding Communicator server | Authentication, server-side feature flags, temporary coordination persistence, calls into Core, calls out to AI and to property context, execution through existing services                                                                                                        | A second product or a web coordinator                                                                                  |

Proposed deployment shape: Core is a module in this monorepo, called in process. No microservice, no separate database, and no extra infrastructure for Stage 1. Context retrieval, AI calls, persistence, and execution stay outside the pure module.

### 2.1 Intended interpretation workflow (Q1)

Context awareness is a property of the workflow, not of every model call. Proposed sequence:

1. Receive the instruction.
2. Interpret with deterministic software where that is sufficient.
3. Where a model is needed, the first model call receives no retrieved business context.
4. Extract the capability, property references, task description, and date references.
5. Retrieve authorized property context through an adapter.
6. Resolve references deterministically where possible.
7. Clarify when the result is ambiguous.
8. A later context-assisted model call only when software still cannot decide.
9. Construct the structured action proposal.
10. Obtain approval before any execution.

The scope distinguishes five stages: initial interpretation; authorized context retrieval; deterministic resolution; optional context-assisted reasoning; action proposal construction. Multi-turn clarification may use temporary conversation state in the orchestration layer. A simple clarification answer must not automatically start another model call.

## 3. Existing functionality that can be reused

Read on 2026-12-01 from commit `9eed74734b842e6edf2115803751bf845bbba159` (application code identical to `main` `7f6bf2f` for these paths). Detail of the approve route is in the compatibility assessment. This section states suitability, not a claim that section 7 of the first coordinator ruling is already met.

### 3.1 Capture-to-proposal path

What was read:

- Android `ManualCaptureUseCase.submit` writes a `PendingCaptureOperation`, then `ManualCaptureRepository.createManualCapture` posts `ManualCaptureRequestWire` (`rawInput`, `capturedAt`, `timezone`) to `POST /api/v1/manual-captures` with the stored idempotency key.
- Web `POST` in `apps/web/app/api/v1/manual-captures/route.ts` authenticates through `runOwnerInterpretationRoute`, fixes `sourceKind` to `owner_manual_capture`, and calls `interpretCapture`. The route states that `rawInput` is not persisted and that no canonical Task is created.
- `interpretCapture` in `apps/web/lib/interpretation/service.ts` fingerprints the request, replays a committed `InterpretationRun` when the idempotency key matches, calls `provider.interpret` with `rawInput`, `capturedAt`, and `timezone` only, and persists `TaskSuggestion` rows through `persistInterpretationOccurrence`.

Suitable as the text-in, proposals-out step, and the first model call is already context-free, which matches Q1. Gaps: no authorized property retrieval, no deterministic property resolution, no clarification loop, and no property on `TaskSuggestion`.

`rawInput` is not stored. That absence is not treated as a defect. Approval integrity requires the exact proposed action, not an indefinite copy of the original instruction. If a later design keeps temporary raw input for recovery, debugging, or audit, it must name the purpose, who may read it, and when it is deleted. Permanent raw conversation storage is not the default.

### 3.2 Confirmation endpoint

What was read is listed in the compatibility assessment. Short form: `POST /api/v1/task-suggestions/{suggestionId}/approve` checks the Owner, a pending status, and `If-Match`. It does not bind a property, a content hash, or an expiry, and `approveOwnerSuggestion` may apply summary points, due instant, and priority from the request. Rocket Core must not reuse that route as-is. It also must not grow a second approval service. The intended shape is one deterministic approval and execution mechanism, with existing domain services performing the business write. Whether that mechanism is reached by extending this route or by a new versioned route is unresolved.

### 3.3 Persistence

`InterpretationRun` and pending `TaskSuggestion` rows are durable proposal records. Android `PendingCaptureOperation` retries one capture. Neither is a multi-turn conversation. Q3: any later temporary conversation rows use the existing Communicator database inside the ADR-020 schema boundary. No second database. Prefer existing suitable persistence before new tables. Ownership: Rocket Core would own coordination state; domain services own business records; Rocket PM stays authoritative for its property records; task services stay authoritative for created tasks. Any added temporary rows would need authenticated user and organization ownership, property-level access checks, a lifecycle and expiration, controlled retention and cleanup, recovery after interruption, and separation from durable audit records. Entire conversation histories are not stored indefinitely. No migration and no persistence implementation are part of Phase 0G. A schema proposal belongs in a later Stage 1 implementation proposal.

## 4. Proposed API contracts

Documentation only. Names are intended shapes for review. The HTTP path that confirms a Core proposal is unresolved. Errors are proposed. No handler is authorized.

Each operation expects an authenticated Owner session. `clientProfile`, if sent, describes display capabilities. It is ignored for identity and authorization. The server chooses the approval policy from the stored proposal type or other trusted server metadata. A client flag must not select the policy.

### 4.1 Start or continue a turn

Proposed request: conversation id or empty; the text; client-supplied capture time; IANA timezone; an idempotency key; optional `clientProfile`.

Proposed response: conversation id; either a clarification question or a proposal. A proposal includes proposal id, version, content hash, resolved property id and the label the user must see, the task description, an optional follow-up local date, the structured intended changes, expiration time, and whether a follow-up is only a date on the task (see section 8.1). It does not include a verified owner-person.

Proposed errors: unauthenticated; feature disabled; organization or property not permitted; validation; idempotency conflict when the same key is reused with a different body; provider failure returned as a failure, not as a task.

### 4.2 Strict confirmation

**Decision (revised ruling §2): a new versioned confirmation route. Mandatory.** The exact URL is **deferred** to Stage 1 interface design (revised ruling §4.1). It MUST follow existing API naming and versioning. It MUST NOT introduce a new versioning framework. The URL is not a Phase 0G blocker. Phase 0G MUST stay independent of route names.

Proposed request, all binding, none of them a substitute for the stored proposal: authenticated actor (from the session, not the body); organization; proposal id; proposal version; capability and action type; resolved property id; the material action payload or its canonical content hash; expiration time; acknowledgement. The request MUST NOT replace the task description, the property, the due date, or any other material field.

Proposed response: the task id existing domain services created, the fields read back after the write, and the conversation status.

Proposed errors: version or hash mismatch (reload and approve the revised proposal); expired; already executed (the same idempotency key returns the original result; a different attempt is rejected); property no longer permitted; feature disabled, including for a proposal that already exists; execution failure with no claim that the task exists.

A material edit is a new proposal version and needs a new approval. The pure module may define and test this policy, the immutable proposal, the validation rules, and the typed outcomes. Phase 0G does not change the HTTP approve route, add persistence, perform a business write, or implement the full workflow.

### 4.3 Reject or cancel

Proposed request: conversation id; proposal id; version. Response: rejected or cancelled, and no task id. Errors: version mismatch; already executed.

### 4.4 Read pending state

Proposed request: conversation id. Response: the clarification or proposal the server still holds, or an empty state. Used after a lost response or an app restart. Errors: unknown conversation; feature disabled; not this user's conversation.

## 5. Conversation state and approval handling

Intended rules:

- State is temporary: current turn context, the pending proposal, and the approval or rejection record needed to finish or audit that proposal. No long-term conversational memory, no preference learning, and no cross-conversation personalization.
- The proposal the server stores for Rocket Core is immutable. Its canonical content hash, or an equivalent server-owned digest, is what confirmation checks. The client does not supply a replacement description or date on the confirmation request.
- Approval binds all of: authenticated actor; organization; proposal id; proposal version; capability and action type; resolved property id; material action payload; expiration time; required permissions. Also enforced: pending status; current authorization; expiration; idempotency; concurrency so two confirms cannot create two tasks; no duplicate business write; revalidation when something material changed; an audit row for the execution outcome.
- Duplicate confirmation: the first success executes once. A retry of that same idempotent request returns that result. Any other confirmation of that proposal is rejected. Today's approve route does not do this; a replay with the same `If-Match` is a conflict. See the assessment.
- Expiry: a proposal past its server expiration is not executable.
- Recovery after interruption reads section 4.4. Where the outcome is uncertain, the server reconciles the existing operation before another business write.
- Reject creates nothing.
- Disabling the feature must not send a pending Core proposal down the legacy approve path (section 6).

### 5.1 Property resolution (amendment A)

Proposed deterministic rules. An identifier produced by a model is never authoritative. Every selected property is checked against authorized records after the caller is authenticated, inside organization, role, and property boundaries.

| Situation                                             | Intended behaviour                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Exact match to one authorized property                | That property is the resolved id on the proposal                                            |
| Partial text matching exactly one authorized property | That property, shown with the label the user must confirm                                   |
| Partial text matching more than one                   | Clarification. No silent choice                                                             |
| No authorized match                                   | No proposal with a property id. Ask for a better reference or report that none is available |
| Model emits an id                                     | Discard it as authority. Resolve only from authorized records                               |

### 5.2 Owner-person resolution (Q5)

Deferred. Not an acceptance requirement. The example "Follow up with the owner of 1587 Hammond on Friday" may become a task on the resolved property whose text still contains that instruction. The system must not invent, infer, or claim an owner-person record. An unresolved person stays descriptive task text. The UI must not show that person as a verified contact. No owner contact record is created or modified. No communication to an owner is started. If a specific person's identity is required for the action to be safe, the system clarifies or reports that the person is unavailable. If an existing authoritative owner relationship is found in data this stage does not already use, report it for review. Do not expand Stage 1 to consume it. This narrows the earlier ruling's optional owner-resolution step. It does not reopen owner-person architecture.

### 5.3 Reminder terminology (amendment B)

Three different things:

| Term                        | Meaning in this stage                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Task with a follow-up date  | A task whose due or follow-up date is stored. This is what Stage 1 may create                                             |
| Stored reminder record      | A schedule row, only if the existing product already supports recording one without sending. Creating one is not delivery |
| Automated reminder delivery | Sending a notification. Remains disabled. Stage 1 does not enable it                                                      |

The Android UI MUST say that a saved follow-up does not mean Clayton will be notified, for as long as delivery stays disabled.

### 5.4 Legacy-route bypass (revised ruling §2.3)

**Mandatory.** A new confirmation route does not by itself stop a strict-policy proposal from being posted to `POST /api/v1/task-suggestions/{suggestionId}/approve`. The legacy route MUST reject a proposal governed by the strict policy. That rejection MUST remain effective when the Core feature flag is off. Classification MUST be trusted and server-owned. A client flag, route preference, or `clientProfile` value is prohibited as the discriminator.

Acceptable approaches, **proposed for Stage 1 design review**, not chosen here:

- A persisted proposal classification.
- A server-owned capability or policy identifier.
- A structurally distinct proposal representation with an enforced execution boundary.

### 5.5 Reconciliation and idempotency (revised ruling §2.4)

**Verified on this tree, not a new store:**

- `persistApproveTaskSuggestion` writes the task, the suggestion update, the responsibility row, and the `AuditEvent` in one `db.$transaction` (`packages/db/src/transactions/a6-owner-suggestion-transactions.ts`).
- `updateTaskSuggestionWithExpectedVersion` updates only when `id`, `organizationId`, and `version` match (`packages/db/src/repositories/suggestion-repository.ts`).
- `TaskSuggestion.approvedTaskId` is unique (`packages/db/prisma/schema.prisma`).
- `owner-suggestion-routes.test.ts` records that approve has no idempotency key: a replay returns HTTP 409 and does not return the created task.

**Consequence.** Atomicity and the unique `approvedTaskId` can stop a second task for the same suggestion. They do not let the client recover the original outcome from the 409. A read of that suggestion id, which already exposes `approvedTaskId`, is an existing reference. A separate idempotency table is **not proposed**. Stage 1 design SHOULD recover the original task through that proposal id before adding infrastructure.

The five cases that MUST be reconcilable without a second task: the transaction commits and the HTTP response is lost; Android retries after a timeout; the app closes immediately after confirmation; two confirmation requests arrive together; a previously successful confirmation is submitted again. The client MUST be able to recover the original outcome or a reliable reference to it.

### 5.6 Shared execution mechanism (revised ruling §2.2)

`approveTaskSuggestion` and `persistApproveTaskSuggestion` are a **direction**, not a finding that they are suitable unchanged. Before Stage 1 implementation, verification MUST show that the shared mechanism:

- cannot substitute unapproved action content
- cannot bypass the strict policy through another entry point
- provides the required atomicity and concurrency
- supports the reconciliation in §5.5
- preserves existing domain ownership
- writes sufficient audit evidence

If it cannot, a narrowly scoped change to that shared mechanism MAY be proposed. Duplicating the business write to avoid editing it is prohibited.

### 5.7 Temporary lifecycle (revised ruling §4.4)

**Configurable policy values, not permanent constants.** Provisional pilot defaults:

| State                                  | Provisional default                                                                                                                                                                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation idle                      | 24 hours after the last meaningful interaction                                                                                                                                                                                                     |
| Conversation absolute life             | 7 days from creation. An expired conversation MUST NOT resume silently                                                                                                                                                                             |
| Proposal validity                      | 24 hours from creation, checked at confirmation. Extending the conversation MUST NOT extend proposal validity                                                                                                                                      |
| Temporary raw input                    | Only while an active conversation, clarification, or interruption recovery needs it. Delete when no longer needed. MUST NOT outlive the conversation unless a later authorization says so. MUST NOT be the default contents of a durable audit row |
| Durable approval and execution records | MUST NOT be deleted only because the conversation expired. Follow existing audit and business-record retention                                                                                                                                     |

Logical expiry MUST be enforced even if a cleanup job does not run. Cleanup SHOULD use existing infrastructure. A new scheduler, worker, or external service is prohibited unless necessity is demonstrated. Phase 0G MAY evaluate expiry from a supplied timestamp and these policy inputs. It MUST NOT implement cleanup.

Raw input (revised ruling §4.3): do not retain it by default beyond the operational need above. No new `rawInput` column is required merely because `InterpretationRun` lacks one. Permanent conversation history, learning, training, and unrestricted logs are prohibited. If a specific audit purpose needs the original instruction, the purpose, period, and access controls MUST be written down before implementation.

## 6. Security and server-side controls

Intended defaults, all off. Client-side flags are not sufficient. Flags live in the surrounding application or adapter. The pure module may receive a policy input. It must not read environment variables, remote configuration, or a flag provider.

| Control                                        | Intended default |
| ---------------------------------------------- | ---------------- |
| Core capability                                | Off              |
| Android coordinator interface                  | Off              |
| Authorized pilot users                         | None             |
| Production business writes for this capability | Off              |
| Reminder delivery                              | Off              |
| Gmail Review                                   | Off              |
| Autonomous execution                           | Off              |

Organization, role, and property permissions stay mandatory.

Feature isolation (amendment D): while the feature is disabled, the strict Core approval policy stays in force for any Core proposal that already exists. Disabling Core blocks new execution. It must not let that proposal fall through to the weaker legacy approve behaviour. Existing non-Core Communicator routes continue.

Minimum property context (amendment E): the adapter retrieves only what Stage 1 needs to match and to show a confirmable label: the authorized property id and the address or name the user must see. It does not send a complete property file, owner dossier, or tenant roster to a model when that subset is enough. Retrieval happens after authorization.

## 7. Backend test and deployment strategy

Three validation levels (Q2). No web coordinator and no separate web shell.

| Level                   | What it is                                                                                        | What it is not                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Phase 0G                | Pure module tests, including approval policy on supplied inputs and an explicit clock             | Android, HTTP, a database, or a model provider |
| Stage 1 backend         | Authenticated API tests and integration tests, plus a minimal dev harness that is not a web shell | Final user acceptance                          |
| Stage 1 user acceptance | The existing Android app on Clayton's phone                                                       | Satisfied by API tests alone                   |

ADR-012 provision 5 allows a minimal internal client for early integration testing. This draft treats authenticated API tests and that harness as that client for backend validation, and the existing Android app as the usable interface for acceptance. ADR-012 is not edited. No wording conflict is claimed: the ADR permits a minimal client and also says Stage 1 is not operationally complete until a person uses a usable interface. A web shell is not required by that sentence.

Each operational gate still needs its own recorded authorization: private backend test environment; synthetic data before live data; building an Android test package; installing it on Clayton's phone; deploying a Core-enabled backend; enabling Core for Clayton only; permitting live business writes; releasing to anyone else. Installing the app does not enable the backend. Merging a pull request does not deploy it.

## 8. Software-first and AI usage

No cost or latency baseline exists. Q6 approves measuring first. That is not an open-ended exemption.

Step A, on the authorized synthetic-data run, record and separate successful, clarification, and failed requests:

- AI calls per completed task
- AI calls per clarification turn
- input and output tokens
- estimated cost per completed task
- model latency
- end-to-end proposal latency
- approval-to-execution latency
- interpretation failures
- clarification frequency
- successful completion rate
- percentage resolved without AI

Step B numerical acceptance thresholds are **deferred** until that baseline exists (revised ruling §4.2). They MUST be submitted for review before Stage 1 is declared complete. This draft does not invent them. No separate analytics platform is proposed.

**Pre-pilot operational safety limits are a different requirement.** They MUST be proposed before any AI-enabled pilot, and they MAY later change by an authorized configuration change. They are not the Step B targets. The proposal MUST cover: maximum model calls per interaction or workflow; maximum retries; maximum clarification-loop length; request timeout behaviour; input and output size limits; model failure handling; cost containment and emergency disablement.

Immediate structural rules, in force without waiting for Step B:

- No model call for a standard approval button press.
- No model call for deterministic permission checks.
- No model call for execution verification when software can read the saved record.
- No repeated interpretation of unchanged inputs.
- Bounded retries and bounded clarification loops.
- A defined timeout and a defined failure behaviour.
- No uncontrolled chain of model calls.

Instrumentation must not record tenant, owner, or property detail beyond what the metric needs.

| Operation                                             | Intended mechanism                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Exact, partial, multiple, and empty property matching | Conventional software against authorized records                                                                 |
| Date calculation in `America/Vancouver`               | Conventional software (ADR-018), given an explicit timestamp                                                     |
| Permission checks, expiry, version, hash, idempotency | Conventional software                                                                                            |
| Task creation and read-back                           | Existing domain services                                                                                         |
| Audit of approve or reject                            | Existing audit write on the execution path                                                                       |
| Informal language, when software cannot classify it   | One context-free model call                                                                                      |
| Ambiguity the matcher cannot settle                   | A clarification question. The user's answer is applied by software. Another model call only when still necessary |
| Approve or reject button                              | No model call                                                                                                    |

## 9. Acceptance tests

One successful conversation is not acceptance. Owner-person resolution is not in this list.

Core functionality:

- Capture a task using an exact property address.
- Resolve a property from a partial address.
- Request clarification when multiple properties match.
- Resolve relative dates using Vancouver time.
- Create an approved task and verify the saved record.
- Leave an unresolved owner reference as descriptive task text, and do not show it as a verified contact.

Security and approval:

- Cancel a proposal without creating a task.
- Reject unauthorized property access.
- Reject duplicate confirmation requests.
- Reject expired or materially changed proposals.
- Prevent access when the server-side feature flag is disabled, including a Core proposal that already exists, with no fallback to legacy approval.

Android reliability:

- Recover from network interruptions.
- Handle app closure during a pending approval.
- Prevent duplicate tasks after repeated button presses.
- Display genuine backend failures accurately.
- Preserve existing Communicator functionality.
- State clearly that a saved follow-up does not send a notification while delivery is disabled.

Operational safeguards:

- Verify reminder delivery remains disabled.
- Verify Gmail Review remains disabled.
- Verify AI usage and execution audit records, without extra sensitive payloads.
- Demonstrate the server-side kill switch.
- Complete synthetic-data testing before live-data testing.
- Step A metrics recorded, and Step B thresholds approved, before Stage 1 is called complete.

Failure recovery (amendment C). Where the outcome is uncertain, reconcile the existing operation before another business write:

- The business write succeeds and the HTTP response is lost.
- The user confirms again after a timeout.
- The app restarts while a proposal is pending.
- Permission changes after the proposal was created.
- Property context is unavailable before approval.
- The feature is disabled while a proposal is pending.
- The AI provider fails.
- The proposal expires.
- A material edit requires a new approval.

## 10. Dependencies, blockers, and unresolved questions

Dependencies before implementation approval, not before this draft:

- Communicator production containment, with evidence, then PM containment as its own authorization.
- PR #2 merged only after explicit authorization, then PR #1 rebased and merged only after its own authorization.
- This draft updated onto that documentation baseline, still a draft, with all four CI checks passing, then returned for review.
- A Phase 0G proposal, then an authorized and validated Phase 0G module, then this document reconciled to that module.

Blockers for calling the current code "already Stage 1":

- Approve does not bind a property, a content hash, or an expiry, and it can replace summary points and the due instant.
- Capture does not resolve a property.
- No server-side Core kill switch exists.
- No synthetic-data environment and no Step A baseline exist yet.

Questions the director has now answered, recorded so they are not reopened:

- Q1. ADR-006 stands. The first model call stays context-free. No ADR edit.
- Q2. API tests and a non-web harness validate the backend. Android acceptance is separate. ADR-012 is not edited. No wording conflict found.
- Q3. Temporary rows, if later authorized, use the communicator database and the ADR-020 boundary. No second database. No Phase 0G migration. No ADR edit.
- Q4. Long-term memory, preference learning, voice, screen awareness, screenshots, screen capture, share-sheet, and further conversational interfaces are deferred, not rejected. Master §23 and ADR-007 stay as written. Native Android may later be richer than a commercial PWA. Parity is not required. Stage 1 builds none of that infrastructure.
- Q5. Owner-person resolution is deferred and is not an acceptance test.
- Q6. Measure first, then propose numbers, and get those numbers approved before Stage 1 is complete.
- Q7. Do not reuse the current approve route as-is, and do not build a second approval engine. The URL is unresolved pending the assessment.

Resolved by the revised ruling, and no longer open:

- Confirmation route shape: a new versioned route. Exact URL deferred (§4.2).
- Step B numbers: deferred until the baseline. Pre-pilot safety limits are separate (§8).
- Raw input: restricted. Not stored by default beyond the active need (§5.7).
- Temporary lifecycle: provisional configurable defaults in §5.7. Cleanup design is still for Stage 1, using existing infrastructure.

Still unresolved:

- The exact confirmation path string, during Stage 1 interface design.
- Which of the three server-owned classification approaches in §5.4 is used.
- Whether `approveTaskSuggestion` and `persistApproveTaskSuggestion` pass the §5.6 checklist without a narrow change.
- Step B numbers, after Step A.
- How expired temporary rows are cleaned up with existing infrastructure.

### 10.1 Contradiction review

Documents actually read for this pass: master §§4, 5, 22, and 23; ADR-001, ADR-006, ADR-012, and ADR-020; the Android coordinator ruling header; the verbatim Stage 1 scope ruling Question 7; the revised ruling §§2, 4, 5, 6, 7, and 9.

No new conflict requires an ADR or master edit. The revised ruling §2 supersedes Question 7's preference to extend the legacy approve route. That supersession is recorded in [rulings/README.md](rulings/README.md). ADR-012 still permits a minimal internal client and still requires a usable interface for operational completion; §7 follows that without a web shell. ADR-020 still forbids a Phase 0G migration; §5.7 does not add one. Master §23 still lists later Android capabilities; §11 defers them. ADR-001's automated import check is not present yet in `packages/domain/eslint.config.mjs` (it only spreads `@aicaa/eslint-config/next`). That is a gap for the Phase 0G proposal, not a contradiction in this scope. None of those files were edited.

## 11. Exclusions and authorization boundaries

Excluded from this stage: voice; share-sheet integration; screenshots and screen capture; Android screen awareness; push notifications; a commercial PWA; WhatsApp; long-term memory learning; preference learning; autonomy levels 3 and 4; automated reminder delivery; maintenance request creation; tenant communications; email drafting and sending; general-purpose PM dashboard questions; additional business capabilities; a web coordinator. These are deferred, not rejected, except where an ADR already caps autonomy at level 2 for Stages 1–3 (ADR-008). A later scoped approval may consider the deferred items. This draft does not build them.

This document does not authorize production containment, a pull-request merge, Phase 0G implementation, Stage 1 implementation, a backend deploy, feature activation, or a production data change. Clayton authorizes each gate separately.

## 12. Phase 0G assumptions

The scope ruling accepts the following, subject to the module matching the master document and the ADRs. They are confirmed as assumptions for planning. They are not a claim that Phase 0G has been built.

1. Core will be a pure in-process module in this repository.
2. The module will not open a socket or use a database.
3. The module will not write a business record or send a reminder.
4. Package boundaries and forbidden imports will be enforced by an automated check.
5. Inputs and outputs will be typed. Approval policy inside the module will be deterministic.
6. The module will run on a supplied or mocked interpretation result.
7. Property retrieval, model calls, persistence, and task execution will stay outside the module.
8. There will be no Core microservice and no second database.
9. The first model call will stay context-free (ADR-006 and Q1).
10. Temporary conversation persistence stays deferred past Phase 0G. No migration in that phase.
11. Feature controls default to off.
12. `America/Vancouver` remains the default IANA zone.
13. Existing Communicator routes still run when Core is disabled.
14. Feature flags are read only in the surrounding application or adapter. The pure module may receive policy inputs. It must not read environment variables, remote configuration, or a flag provider.
15. Any time-dependent policy receives an explicit clock or timestamp. The module does not read the process clock itself for that decision.
16. Lifecycle durations in §5.7 are supplied policy inputs, not constants compiled into the module.
