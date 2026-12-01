# Stage 1 scope — Android phone coordinator

**Draft — Pending Phase 0G Validation**

Planning draft only. Clayton authorized this documentation on 2026-12-01. The governing ruling is [rulings/PHASE_ANDROID_COORDINATOR_RULING.md](rulings/PHASE_ANDROID_COORDINATOR_RULING.md) (APPROVED WITH CONDITIONS, planning only). Nothing in this file is an implementation authorization, a merge authorization, or a production change.

Wording below is proposed or intended. It does not create a new architectural commitment. Assumptions about Phase 0G are listed in section 12 and have to be reconciled before any Stage 1 implementation approval.

## 1. References

Verified against `docs/rocket-core/MASTER_ARCHITECTURE.md` and the ADR files in `docs/rocket-core/decisions/`. Section numbers are the numbered headings in the master document.

| Source                                                                    | What this draft uses it for                                                                                                |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Master §4 Architectural Layers                                            | Interfaces, Core, integration, and specialized apps stay separate                                                          |
| Master §5 Architectural Deployment Strategy                               | Modular monolith; no separate Core service for this stage                                                                  |
| Master §6 AI Usage Policy                                                 | Software first; AI only where deterministic software is not enough                                                         |
| Master §7 AI Cost and Performance Controls                                | Record cost and latency; do not invent a baseline                                                                          |
| Master §9 Source-of-Truth Ownership                                       | Apps keep business records. Core does not become the task or property store                                                |
| Master §10 Generalized Entity Resolution                                  | Exact match, alias, then clarification. AI is last                                                                         |
| Master §11 Context Management                                             | Working context for the current case, not a new memory product                                                             |
| Master §16 Permission-Based Autonomy and §17 Permission Scope             | Approval is for a specific action and its parameters                                                                       |
| Master §19 Failure Recovery                                               | A failed or interrupted step is reported, not invented as success                                                          |
| Master §21 Reminder Capabilities                                          | Capture of a reminder is not delivery                                                                                      |
| Master §22 Shared Backend Strategy                                        | One backend. Android may be the richer personal client                                                                     |
| Master §23 Native Android Capabilities                                    | Text is in scope for Stage 1. Voice, share, screen capture, and notifications are later, and section 11 excludes them here |
| Master §24 Commercial PWA Capabilities                                    | Deferred. No commercial shell in this stage                                                                                |
| Master §26 Stage 1: Context-Aware Task Capture                            | The milestone this draft narrows to property-linked task and reminder capture                                              |
| [ADR-001](decisions/ADR-001-logical-module-first.md)                      | Pure in-process module. No separate service on day one                                                                     |
| [ADR-002](decisions/ADR-002-task-system-of-record.md)                     | Communicator `Task` stays the task system of record                                                                        |
| [ADR-006](decisions/ADR-006-memory-versus-context-free-interpretation.md) | First interpretation pass stays context-free                                                                               |
| [ADR-007](decisions/ADR-007-hybrid-memory-capture.md)                     | Working context is allowed. Long-term memory is not this stage                                                             |
| [ADR-008](decisions/ADR-008-autonomy-ceiling.md)                          | Stages 1–3 stop at approved execution                                                                                      |
| [ADR-009](decisions/ADR-009-reminder-reuse.md)                            | Follow-up capture without delivery                                                                                         |
| [ADR-012](decisions/ADR-012-shared-api-without-parity.md)                 | Existing communicator is the initial interface. Provision 5 prefers reuse over a new frontend                              |
| [ADR-014](decisions/ADR-014-no-silent-entity-commit.md)                   | Property confirmation is part of the action approval, and a separate question when the match is ambiguous                  |
| [ADR-018](decisions/ADR-018-timezone.md)                                  | `America/Vancouver` is the IANA zone for local intent. Not a fixed offset                                                  |
| [ADR-019](decisions/ADR-019-service-authentication.md)                    | In-process call still carries service principal, user, organization, and the approved payload                              |
| [ADR-020](decisions/ADR-020-core-schema.md)                               | Any later Core rows would be a schema inside the communicator database. No migration is authorized                         |

## 2. Proposed component boundaries

Intended split, matching ruling section 4 and ADR-001. Not a design to build in this pull request.

| Part                            | Proposed responsibility                                                                                                                                                                                                    | Not its job                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Existing Android app            | Presentation and interaction: text entry, showing clarification, showing the proposal, approve or reject, showing the verified result, keeping a pending capture across a process death                                    | Interpretation, property authority, task writes, delivery                                             |
| Rocket Core                     | Proposed pure in-process module: interpret the instruction from supplied text, decide when clarification is required, prepare a structured proposal, require approval, and accept a verified execution result from outside | Network, database, business writes, delivery, or a call to an AI provider from inside the pure module |
| Existing domain services        | Own business records and execution: property lookup through the authorized integration, task creation, reminder-schedule recording, audit                                                                                  | Becoming Core, or being bypassed by the phone                                                         |
| Surrounding Communicator server | Authentication, server-side feature flags, persistence of temporary proposal state, calls into Core, calls out to AI and to PM context, execution through existing services                                                | A second product                                                                                      |

Proposed deployment shape: Core is a module in this monorepo, called in process. No microservice, no separate database, and no extra infrastructure for Stage 1. External context, AI calls, persistence, and execution stay outside the pure module, in the surrounding layers ADR-001 already requires. A separate PostgreSQL schema inside the communicator database (ADR-020) is a later persistence question, not a second database, and no migration is part of this draft.

## 3. Existing functionality that can be reused

Read on 2026-12-01 from the tree at `ab0912503e5201eb99d1406db2439154d355792c` (application code identical to `main` `7f6bf2f` for these paths). Each item says what was read and whether it meets ruling section 7 without modification.

### 3.1 Capture-to-proposal path

What was read:

- Android `ManualCaptureUseCase.submit` writes a `PendingCaptureOperation`, then `ManualCaptureRepository.createManualCapture` posts `ManualCaptureRequestWire` (`rawInput`, `capturedAt`, `timezone`) to `POST /api/v1/manual-captures` with the stored idempotency key. `ManualCaptureOutcome.classify` decides whether `pendingStore` keeps the operation. `discardPending` clears it only after the caller has the result.
- Web `POST` in `apps/web/app/api/v1/manual-captures/route.ts` authenticates through `runOwnerInterpretationRoute`, fixes `sourceKind` to `owner_manual_capture`, and calls `interpretCapture`. The route comment states that `rawInput` is not persisted and that no canonical Task is created.
- `interpretCapture` in `apps/web/lib/interpretation/service.ts` fingerprints the request, replays a committed `InterpretationRun` when the idempotency key matches, calls `provider.interpret` with `rawInput`, `capturedAt`, and `timezone` only, builds `TaskSuggestion` rows, and persists them with `persistInterpretationOccurrence`.

Suitable to reuse as the text-in, proposals-out step. It does not, without modification, satisfy the Stage 1 workflow or the section 7 safeguards:

- The provider call receives no property records. That matches ADR-006. It does not retrieve authorized property context, resolve a property, or ask a clarification when several properties match.
- `TaskSuggestion` (domain entity and Prisma model) has summary points, due instant, priority, recipient, version, and status. It has no property id, no owner-person id, and no proposal hash of a property-linked action.
- The route returns proposals. Approval is a later call. That split is worth keeping.
- Idempotent replay avoids a second provider call for the same capture. It is not a multi-turn conversation.

### 3.2 Confirmation endpoint

What was read:

- `POST /api/v1/task-suggestions/[suggestionId]/approve` in `approve/route.ts`. It requires an Owner route context, an `If-Match` suggestion version (`parseSuggestionIfMatch`), body acknowledgement `suggestion_approved`, a responsibility selection, and optional summary points, due instant, and priority (`parseApproveSuggestionBody`). It calls `approveOwnerSuggestion`.
- `approveOwnerSuggestion` in `apps/web/lib/suggestions/mutations.ts` loads the suggestion for that owner and organization, calls domain `approveTaskSuggestion`, then `createStandaloneTask` and `persistApproveTaskSuggestion` in one transaction, with an audit action `suggestion.approve`.
- `approveTaskSuggestion` in `packages/domain/src/state-machines/task-suggestion.machine.ts` checks `approve_task_suggestion`, rejects a terminal status (`pending` only; `approved`, `dismissed`, and `merged` are terminal), and checks the If-Match version.
- Android `ProposalOwnerRepository.approve` posts to that approve path. `ProposalOwnerRepository.dismiss` posts to the dismiss path. Dismiss does not create a task.

Section 7, item by item:

| Safeguard                           | Met without modification?                                                                                                                                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authenticated user                  | Yes. The Owner actor and organization come from the server session, not from the body                                                                                                                                                  |
| Exact proposed action               | No. The approve body may replace summary points, due instant, and priority at confirmation time. There is no comparison to a stored hash of the proposal the user was shown                                                            |
| Resolved property                   | No. The suggestion has no property field, and approve does not take or check one                                                                                                                                                       |
| Intended changes                    | Only as free-text summary points and an optional due instant. Not a structured property-linked change set                                                                                                                              |
| Proposal version                    | Yes for the suggestion row. `If-Match` must match `version`, and approve bumps it                                                                                                                                                      |
| Duplicate confirmation              | Partially. A second approve of a terminal suggestion fails the state machine, and a stale `If-Match` fails the precondition. There is no idempotency key on approve, unlike capture                                                    |
| Expiry                              | No. `approveTaskSuggestion` does not read an expiry. `TaskSuggestion` has retention metadata, not an approval deadline                                                                                                                 |
| Material change before confirmation | No dedicated revalidation. An edit uses `editTaskSuggestion` and bumps `version`, so a stale approve fails. An approve request that itself carries different summary points or a different due instant is accepted as the task content |
| AI cannot waive approval            | The approve function is ordinary software. Nothing in this path asks a model whether approval is required                                                                                                                              |

Conclusion: reuse the endpoint only behind an adapter that adds the missing bindings. Do not treat today's approve call as already satisfying section 7.

### 3.3 Persistence and temporary conversation state

What was read:

- `InterpretationRun` (`interpretation_runs`): organization, idempotency key (unique with organization), request fingerprint, source kind, outcome, model and policy versions. It does not store `rawInput`.
- `TaskSuggestion`: durable pending proposal until approve, dismiss, or merge. `interpretationRunId` links 0..N suggestions to one run.
- Android `PendingCaptureOperation` in the local pending store: the phone can retry the same capture after a process death. That store is the capture tuple, not the server's conversation.

Suitable as the proposal record and as capture retry. Not suitable, without a new temporary record, for ruling section 6's conversation context: clarification questions, the resolved property, the proposal version the user approved, or recovery of a pending approval after the app is killed if the phone no longer holds the suggestion id. `rawInput` is deliberately not stored, so the server cannot rebuild the conversation from the run row.

No long-term conversational memory, preference learning, or cross-conversation personalization was found on this path. That absence matches the Stage 1 exclusion. It is not evidence that a later stage is forbidden (ADR-007).

## 4. Proposed API contracts

Documentation only. Names are intended shapes for review, not a commitment to paths or fields. Errors are proposed. No handler is authorized.

The phone would keep using the existing capture and suggestion routes only where section 3 says they already fit. The coordinator-specific operations below are the proposed gap. Each one is expected to require an authenticated Owner session. `clientProfile`, if sent, is a capability description and is ignored for identity and authorization.

### 4.1 Start or continue a coordinator turn

Proposed request: conversation id or empty for a new one; the text instruction; client-supplied capture time; IANA timezone; an idempotency key; optional `clientProfile`.

Proposed response: conversation id; either a clarification question, or a proposal. A proposal includes proposal id, version, resolved property id and the label the user must see, optional owner contact as retrieved and not invented, optional follow-up local date, the structured intended changes, and a content hash.

Proposed errors: unauthenticated; feature disabled; organization or property not permitted; validation; idempotency conflict when the same key is reused with a different body; provider failure returned as a failure, not as a task.

### 4.2 Approve

Proposed request: conversation id; proposal id; version; content hash; explicit acknowledgement. No free-text override of the property or the changes.

Proposed response: the task id that existing domain services created, the verified fields read back after the write, and the conversation status.

Proposed errors: version mismatch; hash mismatch (the client is told to reload and approve again); expired; already executed (same body and key returns the original result; a second different attempt is rejected); property no longer permitted; feature disabled; execution failure with no claim that the task exists.

### 4.3 Reject or cancel

Proposed request: conversation id; proposal id; version.

Proposed response: proposal status `rejected` or `cancelled`. No task id.

Proposed errors: version mismatch; already executed.

### 4.4 Read pending state

Proposed request: conversation id.

Proposed response: the same clarification or proposal the server still holds, or an empty state when nothing is pending. Used after a dropped network response or an app restart.

Proposed errors: unknown conversation; feature disabled; not the authenticated user's conversation.

## 5. Conversation state and approval handling

Intended rules:

- State is temporary: the current turn's context, the pending proposal, and the approval or rejection record needed to finish or audit that proposal. No long-term conversational memory, no preference learning, no cross-conversation personalization, and no new learning store.
- Recovery after interruption is a read of that temporary state (section 4.4) plus the Android pending-capture store for the in-flight HTTP call. Closing the app must not create a task and must not drop a proposal the server still considers pending.
- Approval is bound to the authenticated user, the exact proposed action, the resolved property, the intended changes, and the proposal version (and the content hash in the proposed contract).
- Duplicate confirmation: the first successful approve executes once. A retry of that same request returns the same result. Any other confirmation of that proposal is rejected.
- Expiry: a proposal past its intended deadline is not executable. The user must start again or receive a new proposal. The deadline is proposed as a server timestamp on the proposal. No number is chosen here.
- Tamper and material change: if the property, the changes, or the version differ from what was approved, the server revalidates and requires a new approval. AI does not decide that a change is immaterial.
- Reject creates nothing.
- Reminder capture, if the proposal includes a follow-up, records the follow-up through the existing schedule machinery only. It does not enable delivery (ADR-009).

## 6. Security and server-side controls

Intended defaults, all off, per ruling section 8. Client-side flags are not sufficient.

| Control                                        | Intended default |
| ---------------------------------------------- | ---------------- |
| Core capability                                | Off              |
| Android coordinator interface                  | Off              |
| Authorized pilot users                         | None             |
| Production business writes for this capability | Off              |
| Reminder delivery                              | Off              |
| Gmail Review                                   | Off              |
| Autonomous execution                           | Off              |

`clientProfile` may describe what the client can display. It is never identity, never an organization, and never permission to write.

Organization, role, and property permissions stay mandatory. A property the user cannot access is not offered as a resolved match and cannot be confirmed.

Disabling Core is intended to remove only the coordinator routes. Existing manual capture, suggestion review, tasks, and handoff stay available. That separation is a requirement of the kill switch, not a claim that a flag exists today. No such Core flag was found in this reading.

The kill switch is server-side. A phone build that still shows the entry point must receive a disabled response and must not write.

## 7. Backend test and deployment strategy

Proposed order. Each gate needs its own recorded authorization (ruling section 1D). This draft does not grant any of them.

1. Private backend test environment, authorized before any personal Android test against a server that has the capability.
2. Synthetic data before any live business data.
3. Building an Android test package.
4. Installing that package on Clayton's phone.
5. Deploying a Core-enabled backend.
6. Enabling Core for Clayton only.
7. Permitting writes to live business data.
8. Releasing to anyone else. Out of Stage 1.

Installing the app and enabling the backend are different operations. A sideload does not turn the feature on. Merging a pull request does not deploy it.

Acceptable checks before a phone is involved: automated integration tests and direct authenticated API calls. A separate internal web coordinator is deferred (ruling 1E). CLI and API tests are the intended harness.

## 8. Software-first and AI usage

No performance or cost baseline was found for a coordinator conversation. Do not treat any number in older suggestion tests as that baseline. The baseline is intended to be the first authorized synthetic-data run: record the metrics below, then set targets from that run before live-data testing. Until then the only targets are qualitative: a button press does not call a model; a failed model call does not create a task; delivery stays off.

| Operation                                        | Intended mechanism                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| Exact property lookup                            | Conventional software                                                    |
| Property alias matching                          | Conventional software                                                    |
| Standard date calculation in `America/Vancouver` | Conventional software (ADR-018). Not a fixed PST/PDT offset              |
| Permission checks                                | Conventional software                                                    |
| Approval enforcement, expiry, version, and hash  | Conventional software                                                    |
| Task creation and read-back                      | Existing domain services                                                 |
| Audit of the approve or reject                   | Existing audit write on the execution path                               |
| Informal language interpretation                 | AI may be used                                                           |
| Ambiguity the matcher cannot settle              | AI may propose a question. The user answers. Software applies the answer |
| Reasoning where no deterministic rule exists     | AI may be used, then software validates                                  |
| Approve or reject button                         | No AI call                                                               |

Metrics to record on every test run: AI call count, latency, error count, and estimated cost. No dollar target is stated here because no baseline exists.

## 9. Acceptance tests

One successful conversation is not acceptance.

Core functionality:

- Capture a task using an exact property address.
- Resolve a property from a partial address.
- Request clarification when multiple properties match.
- Resolve relative dates using Vancouver time.
- Create an approved task and verify the saved record.

Security and approval:

- Cancel a proposal without creating a task.
- Reject unauthorized property access.
- Reject duplicate confirmation requests.
- Reject expired or materially changed proposals.
- Prevent access when the server-side feature flag is disabled.

Android reliability:

- Recover from network interruptions.
- Handle app closure during a pending approval.
- Prevent duplicate tasks after repeated button presses.
- Display genuine backend failures accurately.
- Preserve existing Communicator functionality.

Operational safeguards:

- Verify reminder delivery remains disabled.
- Verify Gmail Review remains disabled.
- Verify AI usage and execution audit records.
- Demonstrate the server-side kill switch.
- Complete synthetic-data testing before live-data testing.

## 10. Dependencies, blockers, and unresolved questions

Dependencies before implementation approval, not before this draft:

- Communicator production containment, with evidence, then PM containment as its own authorization (ruling section 2).
- PR #2 merged only after explicit authorization, then PR #1 rebased and merged only after its own authorization.
- A Phase 0G proposal, then an authorized and validated Phase 0G module, then this document reconciled to that module.

Blockers for calling the current code "already Stage 1":

- Approve does not bind a property, a content hash, or an expiry (section 3.2).
- Capture does not resolve a property or run a clarification loop (section 3.1).
- No server-side Core kill switch exists (section 6).
- No synthetic-data environment is authorized by this draft.

Unresolved questions for the Architecture Director:

- ADR-006 versus a context-aware reading of Stage 1. The ruling's own order (interpret, then retrieve context) matches ADR-006 if `provider.interpret` stays free of property records and a later software step does the lookup. Feeding property rows into the first model call would conflict with ADR-006. This draft assumes the first pass stays context-free. Confirm that assumption.
- ADR-012 provision 5 allows a minimal internal client for early testing. Ruling 1E defers a separate internal web coordinator and allows CLI and API tests. This draft follows 1E. Confirm that this does not withdraw the ADR-012 permission, and that API tests count as that minimal client.
- ADR-020 places later conversation and approval rows in a schema inside the communicator database. Ruling section 4 forbids a separate Core database. Those are compatible if the schema is not treated as a security boundary and if Phase 0G still ships with no migration. Confirm that temporary Stage 1 state, when eventually authorized, is allowed to be that schema rather than new columns on `TaskSuggestion`.
- ADR-007 permits working context and does not permanently ban later long-term memory. Ruling section 6 excludes long-term memory from Stage 1. No conflict is claimed for this stage. Confirm that the exclusion is stage scope, not a reversal of ADR-007.
- Master §23 lists voice, screen awareness, share, and notifications as eventual Android capabilities. Section 11 excludes them from Stage 1. No ADR is reopened. Confirm that the exclusion is stage scope only.
- Owner-person resolution remains unavailable: property records hold contact strings, not a verified owner person. Stage 1 may display those strings. It must not invent a person. Confirm that this limit still stands.
- No cost baseline exists (section 8). The director is asked to accept "measure first, then set numbers" rather than a numeric target in this draft.

## 11. Exclusions and authorization boundaries

Excluded from this stage, per ruling section 11: voice; share-sheet integration; screenshots and screen capture; Android screen awareness; push notifications; a commercial PWA; WhatsApp; long-term memory learning; autonomy levels 3 and 4; automated reminder delivery; maintenance request creation; tenant communications; email drafting and sending; general-purpose PM dashboard questions; additional business capabilities. A later scope may consider any of these. This draft does not.

Authorization boundary, per ruling section 14. This document does not authorize production containment, a pull-request merge, Phase 0G implementation, Stage 1 implementation, a backend deploy, feature activation, or a production data change. Clayton authorizes each gate separately. Previously settled ADR decisions are not reopened. The intended outcome is the narrowest reliable Core on Clayton's phone, on a foundation that can be reused.

## 12. Phase 0G assumptions

Each line is an assumption to reconcile against the accepted Phase 0G module before Stage 1 implementation is approved. None of them is a claim that Phase 0G has been built.

1. Core will be a pure in-process module in this repository, testable without Android, without PM, without a database, and without an AI provider.
2. The module will not open a socket, write a database, write a business record, or send a reminder.
3. Package boundaries and forbidden imports will be enforced by an automated check.
4. Inputs and outputs will be typed. Approval and policy decisions inside the module will be deterministic.
5. The module will be able to run on a supplied or mocked interpretation result.
6. Property retrieval, model calls, persistence, and task execution will stay in surrounding layers.
7. There will be no Core microservice and no separate Core database.
8. The first interpretation call will remain context-free (ADR-006), with property resolution after that call.
9. Temporary conversation state, if it needs rows, will wait for a Stage 1 persistence authorization and will not be part of the Phase 0G change.
10. Server-side feature flags defaulting to off will wrap the surrounding adapter, not the pure module's unit tests.
11. `America/Vancouver` scheduling will keep using an IANA zone. Presentation labels, including PDT versus PCT, stay a separate non-blocking item.
12. Existing Communicator routes will still run when the Core flag is off.
