# 4. Application integration contract

**Proposed.** The PM context route described in the "existing read" section is the only cross-app contract that exists today. Everything else in this file is the contract to build after approval.

## Roles

| Role                | Examples                                     | Duty                                                                                                                                |
| ------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Conversation client | Personal Android, commercial PWA             | Authenticate the person in that shell, send utterances and confirmations, render Core results. Do not write another app's database. |
| Core                | The new service                              | Hold the registry, decide autonomy, call capabilities, store coordination.                                                          |
| Capability app      | Communicator, PM dashboard, later inspection | Publish a manifest. Execute the operation. Remain the system of record. Re-check authorization. Enforce idempotency on writes.      |

A conversation client is not a capability app, even when it is shipped from the communicator repository. Android displaying a task list may keep calling communicator HTTP during the transition. New cross-app behaviour goes through Core.

## Existing read contract to adopt, not rewrite

PM already publishes this, and Core should call it as capability `pm.context.resolve` at risk `read`:

```text
POST /api/integrations/v1/context/resolve
Authorization: Bearer pmctx_<live|test>_<keyId>_<secret>
X-PM-Organization-Id: <organizationId>   (optional assertion, not a selector)
```

Verified behaviour (`clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md`, route `app/api/integrations/v1/context/resolve/route.ts`):

- Scope `PM_CONTEXT_READ` only. No write scope exists.
- Unknown, revoked, expired, wrong-scope, and wrong-organization failures all return the same `401` body `{"error":"Unauthorized."}`.
- The credential's `app` enum is `ROCKET_COMMUNICATOR` only (`prisma/schema.prisma` enum `IntegrationApp`).
- Matching is deterministic. There is no model call.
- `senderPhone` is accepted and then ignored, and listed in `unsupportedSignals`.
- The response has no maintenance payload.
- Auto-link eligibility is defined by PM. An unrecognised confidence or match reason is not eligible.
- Rate limits are in-process and per instance.
- Audit failure is swallowed so it cannot block the response (`docs/pm-context-integration.md` implementation notes).

Core must ignore unknown response fields. Core must treat `unsupportedSignals` as unused. Core must not send a full message body. The PM document forbids that field.

**Conflict.** The credential is issued to the communicator app identity. A separate Core service is a different trust boundary. Reusing the communicator token from a new host, or adding `ROCKET_CORE` to the enum, is approval item A4. Until that decision, stage 1 design stops at the contract and does not embed a token anywhere.

## Capability manifest

Each app publishes a document Core loads in staging first. Core stores the accepted version in `CapabilityDefinition`. A manifest is not permission to run. Grants are separate.

Proposed fields:

| Field            | Required       | Meaning                                                                               |
| ---------------- | -------------- | ------------------------------------------------------------------------------------- |
| `app`            | yes            | Stable id: `communicator`, `pm-dashboard`, `inspection`                               |
| `operation`      | yes            | Stable id, dotted: `pm.maintenance.create`                                            |
| `version`        | yes            | Integer. Breaking changes increment it                                                |
| `title`          | yes            | Short human label                                                                     |
| `risk`           | yes            | `read`, `draft`, `approved-write`, `autonomous-write`                                 |
| `maxAutonomy`    | yes            | The highest grant Core may store for this operation. Cannot exceed what `risk` allows |
| `inputSchema`    | yes            | JSON Schema for the command input                                                     |
| `outputSchema`   | yes            | JSON Schema for a success body                                                        |
| `sideEffects`    | yes            | `none`, `app-write`, `external-message`, `money`, `legal`                             |
| `idempotency`    | yes for writes | `required`. Reads may say `not-applicable`                                            |
| `scopes`         | yes            | Scopes the app will demand on the credential                                          |
| `compensation`   | yes for writes | `replay-safe`, `reconcile-by-key`, or `human-only`                                    |
| `clientProfiles` | yes            | Which shells may request it                                                           |
| `entityKinds`    | no             | Kinds this operation can resolve or create                                            |

Proposed initial manifests, matching verified routes where they exist:

| Operation                        | Risk             | Backing implementation today                                                                                                                                       | Stage                                               |
| -------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `communicator.capture.interpret` | `draft`          | `POST /api/v1/manual-captures`                                                                                                                                     | 1                                                   |
| `communicator.suggestion.accept` | `approved-write` | Existing approve route with responsibility (`docs/API_CONTRACT.md`)                                                                                                | 1                                                   |
| `communicator.task.reminder.set` | `approved-write` | Owner reminder HTTP is implemented (`docs/API_CONTRACT.md` § Owner reminder schedule). Sending mail stays behind `ENABLE_REMINDER_DELIVERY` (`docs/DEPLOYMENT.md`) | Later than stage 1. Not required to link a property |
| `pm.context.resolve`             | `read`           | `POST /api/integrations/v1/context/resolve`                                                                                                                        | 1                                                   |
| `pm.maintenance.list_open`       | `read`           | **Absent** as an integration. Staff `GET /api/maintenance` is session-authenticated                                                                                | 2, after PM adds a read scope                       |
| `pm.maintenance.create`          | `approved-write` | **Absent.** Do not bind this id to public `POST /api/maintenance`                                                                                                  | 3, after the new endpoint exists                    |
| `inspection.summary.read`        | `read`           | **Absent.** Stub only (`lib/integrations/rocket-inspections/client.ts`)                                                                                            | Not in stages 1–3                                   |

`maxAutonomy` for every stage 1–3 write is `approved-write`. None of them are registered as `autonomous-write`.

## Command envelope

Conversation clients and Core use this shape. Capability apps receive the inner command from Core, not from the phone directly, for any new cross-app write.

```text
POST /v1/commands
Authorization: Bearer <core-session>
Idempotency-Key: <client-generated uuid>
Content-Type: application/json

{
  "clientProfile": "personal-android",
  "operation": "pm.maintenance.create",
  "capabilityVersion": 1,
  "caseId": "case_...",
  "input": { }
}
```

Responses:

| HTTP                                      | Meaning                                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| `200`                                     | Completed. Body includes `commandId`, `status`, and `output`                               |
| `202`                                     | `awaiting_approval`. Body includes the exact input to confirm and a `commandId`            |
| `200` on `POST /v1/commands/{id}/confirm` | The person affirmed that payload. Core then calls the app                                  |
| `409`                                     | Same idempotency key, different request hash                                               |
| `403`                                     | Grant or risk ceiling refuses the operation                                                |
| `409`                                     | App reported a conflict (stale record). Body carries the app's error code                  |
| `202` with `status: ambiguous`            | The app call timed out or returned an unreadable body. The key must be reused to reconcile |

Confirmation is an affirmative request. A missing confirm call is not approval.

The app-facing call:

```text
POST <app-base>/api/integrations/v1/commands/<operation>
Authorization: Bearer <app-issued-integration-credential>
Idempotency-Key: <same key Core stored>
X-Rocket-Request-Id: <id>
X-Rocket-Actor-Id: <actor Core authenticated>
X-PM-Organization-Id: <scope assertion where the app is PM>

{ "input": { }, "caseId": "case_...", "commandId": "cmd_..." }
```

The app must:

- Authenticate the credential and the scope.
- Ignore any caller-supplied organization that disagrees with the credential, the way PM already rejects a mismatched `organizationId` (`docs/pm-context-integration.md` § Request contract).
- On a write, store the idempotency key before the business insert commits, in the same transaction as the business row.
- On replay with the same key and same hash, return the original success body and not insert again.
- On replay with the same key and a different hash, return `409`.
- Write its own audit row.
- Return its new record id. Core stores that id and does not invent a parallel one.

## Entity resolution exchange

Stage 1 flow:

1. Client sends an utterance to `POST /v1/conversations/{id}/turns`.
2. Core calls `communicator.capture.interpret` with the communicator's existing idempotency rules. Raw text is not written to the Core database as a durable body; the turn stores the structured proposal ids the communicator returns. This matches communicator law that manual capture raw input is not persisted on the server (`docs/DATA_RETENTION.md` § Manual Owner-authored capture).
3. Software, not the model, builds hints from structured fields the interpreter marked as present. It calls `pm.context.resolve` with those hints only.
4. Core stores `EntityCandidate` rows and shows them. Auto-link happens only when PM's own policy says the candidate is eligible and approval item A5 allows Core to honour that policy.
5. The person confirms a candidate. Core writes `EntityLink`.
6. The person accepts the task proposal in the communicator capability. Core stores `Case.communicatorTaskId` and attaches the link to the case.

If PM returns no candidate, the task can still be accepted. The case then has no property link. That is an honest outcome, not an error.

## Conversation client API, shared and uneven

Shared routes, both profiles:

- `POST /v1/sessions`
- `POST /v1/conversations`
- `POST /v1/conversations/{id}/turns`
- `POST /v1/commands`
- `POST /v1/commands/{id}/confirm`
- `GET /v1/cases/{id}`

Profile differences are data, not forked handlers:

| Behaviour                        | `personal-android`                                                                                                                 | `commercial-pwa`                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Device Gmail and Messages review | May upload a review the communicator already supports                                                                              | Manifest does not list those operations                                                            |
| Task list rendering              | May continue to call communicator task HTTP for screens that already exist                                                         | Not required to render the communicator task list                                                  |
| Organization switcher            | Single personal scope                                                                                                              | Scope list the actor is granted                                                                    |
| Offline draft capture            | Existing Android retry for manual capture stays a communicator client concern (`docs/ARCHITECTURE.md` capture-to-proposal section) | Online only in the first version. No service-worker business cache unless a later decision says so |

## Errors and observability

Every Core response carries `requestId`. Audit rows use that id. Logs are structured and contain no utterance text, no PM credential, and no recipient token. This follows the communicator's telemetry boundary: operational diagnostics are not a learning signal and not a business record (`docs/SECURITY_AND_PRIVACY.md` § Telemetry; `docs/PROJECT_CONSTITUTION.md` principle "Measurement is not learning").

PM's choice to swallow a failed audit write is not copied. A Core command whose audit insert fails does not proceed to an outbound write.

## Versioning

Additive response fields are non-breaking, matching the PM context compatibility rules (`docs/pm-context-integration.md` § Compatibility rules). Removing a field, changing a risk class, or narrowing an input requires a new `version` and an explicit registry acceptance in staging. Old versions stay callable until no grant references them.

## Non-contracts

- Core will not subscribe to either app's database.
- Core will not share the communicator's Prisma schema or the PM Prisma schema.
- The public maintenance intake route is not an integration endpoint.
- Recipient `/c/[token]` URLs are not Core credentials (`docs/SECURITY_AND_PRIVACY.md` § Recipient authorization).
