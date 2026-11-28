# 7. Permission and autonomy model

**Proposed.** It sits beside the communicator permission model. It does not replace Owner authentication or recipient capability tokens.

## Verified permissions to leave in place

Communicator authorization is two mechanisms, not a role matrix (`docs/SECURITY_AND_PRIVACY.md`):

- The Owner is authenticated with Supabase Google Workspace, one pipeline for cookies and bearer tokens (`docs/ARCHITECTURE.md` § Auth boundary; `docs/SECURITY_AND_PRIVACY.md` § Owner authentication).
- A Recipient has no account. A hashed capability token authorizes scoped task actions (`docs/SECURITY_AND_PRIVACY.md` § Recipient authorization).

PM authorization is different: staff users, organization membership, and property visibility for maintenance (`clayton-web/rocket-pm-dashboard/lib/maintenance/maintenance.service.ts` uses `requireStaffMaintenanceContext` and property scope). Integration calls use a separate machine credential with `PM_CONTEXT_READ` only (`docs/pm-context-integration.md`).

Inspection authorization is Supabase auth plus row-level security as the authority, with a platform-admin allowlist (`clayton-web/rocket-inspection-app/docs/current-architecture.md` § D). **Unverified:** the exact RLS policies. This review did not open the SQL.

These three mechanisms stay. Core does not accept a recipient capability token as a Core session. Core does not grant a PM staff session by holding a communicator Owner JWT.

## Two axes

Every execution asks both questions.

**Action axis.** The grant names a capability id (`pm.context.resolve`, `pm.maintenance.create`). A grant for one operation is not a grant for the app.

**Risk axis.** The manifest's `risk` caps the grant.

| Risk               | Software may do this without a fresh confirmation                   | A fresh confirmation is required             | Not allowed at this risk                                |
| ------------------ | ------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------- |
| `read`             | Call the read capability and show the result                        | No                                           | Any write                                               |
| `draft`            | Produce proposals, summaries, and memory drafts in state `proposed` | Before anything leaves `proposed`            | Writes, sends                                           |
| `approved-write`   | Prepare the payload and stop in `awaiting_approval`                 | Yes, for that exact payload hash             | Running it because a similar one was approved last week |
| `autonomous-write` | Run inside a pre-authorized policy                                  | The policy's creation and any later widening | Anything outside the policy's input bounds              |

Stages 1–3 register no `autonomous-write` capability. The level exists so the registry does not have to be redesigned later. Turning it on for any communicator or PM write is approval item A8 and needs an AI constitution change: the learning ladder stops at approval for consequential actions, and "approved autonomous behaviour" is future only (`docs/AI_CONSTITUTION.md` § Learning ladder).

## Levels a grant may hold

| Level | Name                    | Effect                                                               |
| ----- | ----------------------- | -------------------------------------------------------------------- |
| 0     | `none`                  | The operation is hidden                                              |
| 1     | `read`                  | Risk `read` only                                                     |
| 2     | `draft`                 | Risk `read` and `draft`                                              |
| 3     | `approved-execution`    | The person must confirm this invocation                              |
| 4     | `authorized-autonomous` | Allowed only when risk is `autonomous-write` and a policy row exists |

A grant's level cannot exceed the capability's `maxAutonomy`. Raising `maxAutonomy` is a manifest version change, accepted in staging, not a runtime toggle.

Default for a new capability is level 0 until a person creates a grant. Default for the owner on the stage 1 read and draft operations may be set by the stage plan to level 2, and on writes to level 3. That default is still a grant row, so it can be revoked.

## What "approved" means

An approval is `POST /v1/commands/{id}/confirm` by the authenticated actor, for that `commandId`, while the stored request hash still matches. It is not:

- opening the case
- leaving the screen up
- an earlier approval of a different payload
- the model's recommendation
- a PM auto-link policy (that policy can confirm an entity link only if approval item A5 says so; it never confirms a write)

Recipient selection in the communicator is already "not delivery" (`docs/ARCHITECTURE.md` § Responsibility selection). The same split applies here: confirming a property link does not create a maintenance request. Confirming a maintenance payload does not dispatch a vendor.

## Who may grant

| Actor                                         | Proposed power                                   | Limit                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Personal owner                                | Grants on the personal scope for their own actor | Cannot grant themselves `authorized-autonomous` in stages 1–3, because no such capability exists                               |
| Commercial org admin                          | Grants for actors inside one `TenantScope`       | Cannot grant an operation the manifest did not publish to `commercial-pwa`                                                     |
| Service principal used by Core to call an app | Holds the app credential, not a human grant      | The credential's scopes are the app's ceiling. A stolen Core process must still fail at the app if the credential is read-only |
| Recipient                                     | No Core grant                                    | They keep only the communicator capability link                                                                                |

PM's integration audit already separates a human actor from a machine principal (`prisma/schema.prisma` model `AuditLog`, fields `actorUserId` and `integrationCredentialId`). Core audit does the same: the human who confirmed, and the credential Core used, are both recorded.

## Enforcement points

Both must pass. Either one is enough to stop the write.

1. **Core, before the call.** Domain module checks actor, scope, capability version, grant level, risk ceiling, confirmation hash, and idempotency replay.
2. **The app, during the call.** It checks the credential, the scope, the organization assertion, and its own business rules (active tenancy, staff property visibility, task version). Core's grant is not a privilege the app has to honour if its own rules fail.

The communicator already treats application authorization as authoritative even where database row-level security is deny-by-default (`docs/SECURITY_AND_PRIVACY.md` § Server enforcement). PM treats the credential as the authority for the context route. Core follows that pattern: the database of the app is not opened by Core, so the app's check is the real gate.

## Client profiles are not permissions

`personal-android` and `commercial-pwa` change which operations are offered. A profile does not raise a grant. The commercial shell can be allowed to see `pm.context.resolve` while the personal shell is also allowed to see it, without either shell gaining `pm.maintenance.create`. The personal shell can keep Messages Review, which the PWA manifest simply does not list.

Shared backend compatibility means the session and command routes are the same. It does not mean the same grants.

## Progression

A capability moves along the risk axis only by a new manifest version and a human decision:

1. Publish as `read`. Use it in staging.
2. If a write is needed, publish a different operation id for the write. Do not change the read operation into a write.
3. Grants for the write start at `approved-execution`.
4. `authorized-autonomous` requires a written policy: allowed input bounds, a rate cap, an expiry, a revocation path, and a staging rehearsal that shows a refused out-of-bounds call. None of that is in the first three stages.

Revocation sets `revokedAt` on the grant and is audited. Existing `ambiguous` commands are reconciled. They are not upgraded to success by the revocation, and they are not retried as new work.

## Conflict with "the communicator owns permissions"

The owner asked that the communicator stop owning permissions. **Verified today, it owns its own:** Owner session checks and capability-token checks live in `apps/web` (`docs/ARCHITECTURE.md` § Auth boundary). This proposal does not move those checks. It adds Core grants for cross-app orchestration. The communicator remains the authority for "may this Owner mutate this Task". Core is the authority for "may this actor ask Core to attempt this registered operation".

Moving Owner login itself into Core would be a second identity system. Approval item A2 covers that. Stages 1–3 can have Android obtain a Core session by presenting its existing communicator Owner token to a Core exchange endpoint, and Core verifies that token with the communicator rather than with a new password store. That exchange is proposed and not designed in detail until A2 is answered.
