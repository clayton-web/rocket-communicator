# Stage 1 approval endpoint — compatibility assessment

**Draft — Pending Phase 0G Validation**

Read-only inspection on 2026-12-01 of commit `9eed74734b842e6edf2115803751bf845bbba159`. No code was changed. The final HTTP design is **UNRESOLVED** pending Architecture Director review. This note recommends a direction and explains it. It does not choose the path.

Governing condition: Rocket Core must not reuse `POST /api/v1/task-suggestions/{suggestionId}/approve` as-is, and must not add a second approval engine. Prefer extending that route if a strict contract can be added without weakening it or breaking current clients. The server must choose the policy from stored proposal type or trusted metadata, never from a client flag. If that cannot be done safely, a new versioned route may delegate to the same approval and execution mechanism.

## 1. Callers of the approve route

| Caller                                                                                                                                                                    | What it does                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` in `apps/web/app/api/v1/task-suggestions/[suggestionId]/approve/route.ts`                                                                                          | The HTTP handler. Parses `If-Match` with `parseSuggestionIfMatch`, parses the body with `parseApproveSuggestionBody`, calls `approveOwnerSuggestion`                                          |
| Android `ProposalOwnerRepository.approve` in `apps/android/app/src/main/java/com/aicommunication/assistant/capture/ProposalOwnerRepository.kt`                            | POSTs `ApproveProposalRequestWire` with `acknowledgement = suggestion_approved` and a `responsibility` object, plus `If-Match`. It does not send summary points, a due instant, or a priority |
| Android tests `ProposalOwnerRepositoryTest` and `TaskCaptureViewModelTest`                                                                                                | Assert that path and the acknowledgement                                                                                                                                                      |
| Web tests `apps/web/__tests__/owner-suggestion-routes.test.ts`, `capability-suggestion-retention.test.ts`, and `d082-review-excerpt-retention.test.ts`                    | Call the route or `approveOwnerSuggestion` directly                                                                                                                                           |
| Generated contracts `ApproveTaskSuggestionRequest` in `packages/contracts/openapi/components/schemas/task-suggestion.yaml` and the generated Kotlin and TypeScript models | Publish the request shape, including the optional override fields                                                                                                                             |

No production web page or web client module was found that posts to this path. The web callers in tree are the route, the service function, and tests. Android is the product client.

## 2. Current request and response

Contract: `packages/contracts/openapi/paths/task-suggestions.yaml`, operation `approveTaskSuggestion`, schema `ApproveTaskSuggestionRequest`.

Required body fields: `acknowledgement` (`suggestion_approved`) and `responsibility` (`responsibleParty`, and `recipientId` only when the party is `recipient`).

Optional body fields the server may apply: `summaryPoints`, `dueAt`, `priority`. `recipientId` at the top level is rejected with `RECIPIENT_HANDOFF_NOT_AVAILABLE`.

Header: `If-Match` for the suggestion version. Missing or wrong preconditions use 428 or 412. A terminal suggestion conflicts (409).

Response 200: `{ suggestion, task }`. The task is an unassigned task. The description says this does not create an assignment, a capability, a handoff, or a reminder, and does not send mail.

`parseApproveSuggestionBody` in `apps/web/lib/suggestions/validate-body.ts` enforces the acknowledgement and the responsibility object. `approveOwnerSuggestion` in `apps/web/lib/suggestions/mutations.ts` then uses `command.summaryPoints ?? current.summaryPoints`, `command.dueAt ?? current.proposedDueAt`, and `command.priority ?? current.proposedPriority` when it builds the task.

## 3. Editing behaviour

Editing is a different route: `POST /api/v1/task-suggestions/{suggestionId}/edit`, handler in `edit/route.ts`, service `editOwnerSuggestion`, domain `editTaskSuggestion`. The body may set `summaryPoints`, `proposedRecipientId`, `proposedDueAt`, and `proposedPriority`. Success bumps `version` through `bumpVersion`. A later approve with the old `If-Match` fails.

Android `ProposalOwnerRepository.edit` sends summary points only, with `If-Match`. So the current phone changes proposal text by editing, then approves the new version. It does not put those overrides on the approve body. The approve contract still allows them, and the server applies them when they are present.

## 4. What a strict Rocket Core confirmation would require

From the scope ruling, the confirmation must bind the authenticated actor, the organization, the proposal id, the proposal version, the capability and action type, the resolved property id, the material payload, the expiration time, and the required permissions. The stored proposal is immutable and has a canonical content hash or an equivalent digest. The request must not replace the description, the property, the due date, or any other material field. A material edit is a new version and needs a new approval. Also required: pending status, current authorization, expiration, idempotency, concurrency, a single business write, revalidation, and an audit of the outcome. Policy comes from the stored type, not from the client.

Today's suggestion has no property id, no expiration used by `approveTaskSuggestion`, and no content hash. `approveTaskSuggestion` in `packages/domain/src/state-machines/task-suggestion.machine.ts` checks the capability, the pending status, and the version only.

## 5. Idempotency and transactions

Capture is idempotent. `interpretCapture` stores `InterpretationRun` with `@@unique([organizationId, idempotencyKey])` and replays a committed run. Approve has no idempotency key. `apps/web/__tests__/owner-suggestion-routes.test.ts` states "No approve idempotency in this slice": a second approve of the same suggestion with the same version returns 409, and exactly one responsibility-selection row remains.

`persistApproveTaskSuggestion` in `packages/db/src/transactions/a6-owner-suggestion-transactions.ts` runs one `db.$transaction`: `createTask`, `updateTaskSuggestionWithExpectedVersion` (the `where` includes `version: expectedVersion`), optional recipient check, `createResponsibilitySelection`, excerpt retention, and `createAuditEvent`. A version mismatch or a thrown error rolls the transaction back. That is concurrency control, not replay-safe idempotency. A client that lost the 200 and retries the same approve does not receive the original task. It receives a conflict and must read the suggestion to see `approvedTaskId`.

## 6. Audit

`createAuditEvent` writes an `AuditEvent` row in the same transaction. `approveOwnerSuggestion` sets `action` to `suggestion.approve` and includes the owner, suggestion id, task id, resource version, task status, and request id. The Prisma `AuditEvent` model stores actor kind, owner id, task id, suggestion id, action, outcome, resource version, and request id. It is a durable audit row, separate from the suggestion's pending content. It does not store a property id or a content hash, because the suggestion has neither.

## 7. Backward compatibility

Current Android approve calls send only acknowledgement, responsibility, and `If-Match`. Rejecting extra fields would not break that client. It would change the published OpenAPI contract, which lists `summaryPoints`, `dueAt`, and `priority` as legal approve inputs, and the generated Kotlin `ApproveTaskSuggestionRequest`. Web tests of the happy path do not send those overrides; the server code still honors them.

Existing suggestions have no stored "Core proposal" type. A client flag must not mean "use the strict policy." If the same URL branches on a missing type, a Core proposal that was not tagged would take the legacy path. That is the fallback the scope ruling forbids when the feature is disabled, and it is also a fail-open risk when the feature is enabled.

## 8. Required tests before either design is accepted

Proposed, not written:

- A legacy approve without summary points or due instant still creates one unassigned task and one selection row.
- A legacy approve that sends summary points or a due instant still behaves as the contract says today, if that contract is kept.
- A Core confirmation that sends a different description, property, or due instant is rejected and writes nothing.
- Two concurrent Core confirmations create one task.
- A retry with the same idempotency key after a lost response returns the original task and does not create a second one.
- A Core proposal cannot be approved through the legacy override behaviour while the feature is off.
- A non-Core suggestion still approves when the Core feature is off.
- Version mismatch and expiry write nothing.
- The audit row matches the task that was actually created.

## 9. Can one endpoint safely serve both contracts?

Not by overloading today's parser. `parseApproveSuggestionBody` and `approveOwnerSuggestion` treat optional summary points, due instant, and priority as part of a successful approve. Closing that on the same operation changes the A6 contract. Keeping it and also offering a strict mode selected by the client is forbidden. Keeping it and switching on a stored type is possible only if every Core proposal is tagged by the server and an untagged or disabled Core proposal cannot fall through. That branch would live in the same route that existing clients and the OpenAPI contract depend on. A mistake there weakens either legacy callers or the strict policy.

## 10. Recommendation

**Status: architectural direction approved; exact URL unresolved.** [rulings/PHASE_STAGE1_REVISED_SCOPE_RULING.md](rulings/PHASE_STAGE1_REVISED_SCOPE_RULING.md) §2 approves a new versioned confirmation route and supersedes the earlier preference to extend the legacy contract. The precise path is deferred to Stage 1 interface design (§4.1). It MUST follow existing API naming. It MUST NOT add a versioning framework. This assessment no longer treats the route choice as undecided.

The approved direction is a new versioned confirmation route for Rocket Core proposals, not a change to the request contract of `POST /api/v1/task-suggestions/{suggestionId}/approve`.

Why extending the existing route is unsuitable:

- The published contract allows the request to replace material fields. Strict Core confirmation forbids that. Serving both on one operation means a branch inside the parser that current clients do not send a discriminator for.
- There is no stored proposal type on `TaskSuggestion` today. Inferring the policy from "no extra fields in the body" would treat a careful legacy client and a Core client the same, and would still accept a Core client that adds an override.
- Feature isolation requires a disabled Core proposal to fail closed. The natural bug in a shared route is to skip the strict branch and call `approveOwnerSuggestion` anyway.

How execution stays single (direction only, not a suitability finding):

- The new route MUST authenticate, load the server-owned proposal, check identity, version, expiration, and permissions, and reject material overrides.
- It SHOULD call the existing domain transition and `persistApproveTaskSuggestion` only after the checklist in the scope document (revised ruling §2.2) is satisfied. Those functions are a direction. They are not confirmed suitable without modification.
- The new route MUST NOT create tasks by a second write path.
- The legacy route MUST keep its current contract for legacy proposals and MUST reject a proposal classified as strict-policy. Classification MUST be server-owned. A client flag or `clientProfile` is not sufficient. That rejection MUST hold when the Core feature flag is off.

Phase 0G MAY test the strict policy as pure functions. It MUST NOT add the route.
