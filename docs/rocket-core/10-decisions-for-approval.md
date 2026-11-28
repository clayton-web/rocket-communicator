# 10. Decisions that need the owner's approval

Nothing in `docs/rocket-core/` is approved product law. The items below are the choices that change the design if answered the other way. Stages name which items block them.

Answer in the review. Implementation still needs a real decision record in the communicator when the answer changes communicator law, and a change in the PM repository when the answer changes PM. This file does not assign decision numbers.

## Blocking for stage 1

### A1. What is the commercial PWA?

**Verified.** The communicator web app is a companion, and tests forbid a service worker (`apps/web/__tests__/p1-5-recipient-connectivity.test.tsx`, `docs/PROJECT_CONSTITUTION.md` § What Rocket is). The inspection app is an offline-first PWA (`clayton-web/rocket-inspection-app/README.md`). The PM dashboard is a server-rendered staff and portal app; this review did not find a PWA manifest for it.

**Proposed default.** The commercial PWA is a new online conversation shell on Core. Inspection remains a capability app. The PM dashboard remains a capability app. Android and the new shell share Core's API and do not share screens.

**The other answers change the plan.** If the commercial PWA is the inspection app, stage 1 must not put Core on the offline draft path (`docs/current-architecture.md`). If it is the PM dashboard, Core's first client is a staff web app, and the personal Android integration can wait.

### A2. Personal scope and commercial organizations

**Verified.** The communicator is one Owner, with an organization id from the environment (`docs/PROJECT_CONSTITUTION.md`; `packages/db/prisma/schema.prisma` has no `Organization` model). PM rows belong to an `Organization`, and staff have memberships (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`).

**Proposed default.** Core has an explicit `TenantScope`. The personal owner has one scope. Commercial grants are per PM organization. Android exchanges its existing communicator Owner token for a Core session. The commercial shell uses its own login. Core does not merge the two identity providers in stages 1–3.

**Need an answer on:** whether the personal owner and the PM staff user are the same person with two logins, and which PM organization stage 1 may read.

### A3. Accept a second service and a second database

**Verified constraint.** Simplicity principle item 7 forbids microservices and duplicate databases without a documented need (`docs/PROJECT_CONSTITUTION.md`). One canonical domain lives in the communicator backend today (`docs/ARCHITECTURE.md` § Ownership and reuse map).

**Proposed default.** One Core service, one Core database, modules inside the process, no extra queue product. Task and property databases stay where they are. This is the smallest split that matches "logically independent" and "not an extension of the communicator or the PM dashboard".

**Need an answer on:** approve that split as the documented need, or require Core to start as a package inside the communicator despite the independence requirement. The second option is recorded here as a rejection of the owner's stated requirement, so it should be chosen only deliberately.

### A4. Credential identity for the PM context API

**Verified.** `IntegrationApp` has one value, `ROCKET_COMMUNICATOR`. The only scope is `PM_CONTEXT_READ` (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`). The communicator codebase does not call the endpoint.

**Proposed default.** Add a Core app identity in PM and issue a development credential to the Core staging host. Do not copy a communicator production token into Core.

### A5. May Core auto-link a property?

**Verified.** PM defines when a candidate is eligible to auto-link, and tells the caller to treat unknown confidence values as ineligible (`docs/pm-context-integration.md` § Auto-link policy). Communicator law says representation is not authorization and silence is not approval (`docs/PROJECT_CONSTITUTION.md`).

**Proposed default.** Stage 1 shows candidates and waits for a tap, even when PM marks one eligible. Auto-link can be enabled later for `read` display only. Auto-link never creates a Task or a maintenance request.

## Blocking for stage 2 or 3

### A6. Memory must not enter the first interpretation pass

**Verified.** The first pass is context-free and must not see PM workspace context or Owner history (`docs/AI_CONSTITUTION.md` § Interpretation). Learning evidence is dormant (`docs/PROJECT_CONSTITUTION.md` § Learning).

**Proposed default.** Core may store memory and may show it. Core may resolve entities after the first pass. Core may not put memory or PM rows into the interpretation prompt in stages 1–3.

**The other answer** is an AI constitution amendment. It should not be implied by building the memory tables.

### A7. Retention periods for Core turns and research notes

**Verified.** Communicator retention law covers excerpts, capture text, and audit (`docs/DATA_RETENTION.md`). It does not mention Core, because Core does not exist.

**Need a number** before confirmed memory or turn text is stored in production. Stage 1 avoids the issue by not storing raw capture text. Stage 2 summaries need a rule before they are pinned.

### A8. Autonomous execution stays off

**Verified.** The AI learning ladder treats approved autonomous behaviour as future only (`docs/AI_CONSTITUTION.md` § Learning ladder).

**Proposed default.** The registry has a level for it. No stage 1–3 capability uses it. Maintenance creation and reminder sending are not candidates.

### A9. Where a communicator server credential comes from

**Verified.** Interpret and accept are Owner HTTP routes (`docs/API_CONTRACT.md`, `docs/SECURITY_AND_PRIVACY.md`).

**Proposed default.** Do not put the owner's browser session on the Core server. Add a narrowly scoped server credential in the communicator, in a later communicator change, that can call only interpret and accept. Until that exists, stage 1 can be specified and staged against a test double, and must not call production with a borrowed user token.

### A10. PM write contract

**Need approval of the stage 3 contract** before PM builds it: new scope, new source enum value, idempotency key stored with the insert, no reuse of `POST /api/maintenance`, audit that fails closed, organization taken from the credential.

### A11. Which repository is production PM?

**Unverified.** Public `rocket-pm-dashboard` at `886ddbd` is the codebase this review treated as current. Private `rocket-pm-dashboard-app` at `754c5d83` is a May 2026 inbox schema. Rocket Logic says the Vercel project `rocket-pm-dashboard-app` serves `/dashboard` (`clayton-web/rocketlogic/docs/deployment-ownership.md`) and does not name the Git remote.

**Need an answer** before any stage talks to production PM. Staging can proceed against a database the owner names.

## Direction conflicts to confirm, not optional details

### A12. PM's stub called "Rocket Core"

**Verified.** `StubRocketCoreClient` pretends Core will serve property summaries (`clayton-web/rocket-pm-dashboard/lib/integrations/rocket-core/client.ts`). Email context links still allow `system: "rocket-core"` (`docs/email-thread-context-links.md`).

**Proposed default.** Properties stay in PM. The stub is removed or pointed at PM's own property service in a future PM change. Core will not grow those tables to satisfy the stub.

### A13. Reminder engine reuse

**Proposed default, confirming the assessment in [01-system-architecture.md](01-system-architecture.md).** Reuse the communicator's scheduling rules and keep `TaskReminderSchedule` as the only Task reminder engine. Do not use it as Core's workflow scheduler. Do not add a second reminder engine inside the communicator.

### A14. Inspection stays off the Core critical path

**Proposed default.** Stages 1–3 do not integrate inspection. Field drafts stay local-first.

### A15. Two Gmail accounts stay separate

**Proposed default.** Core does not unify the communicator mailbox and the PM mailbox, and does not read either token store.

## Already accepted, restated so they are not re-litigated

- The three milestones remain property-linked task capture, read-only PM intelligence, and approved maintenance creation, in that order.
- Originating apps keep their business records.
- AI does not execute writes.
- The first production write waits for staging, audit, idempotency, duplicate handling, and failure recovery.
- This pull request is documentation only.

## Suggested reply

A short reply on A1 through A5 unblocks a stage 1 implementation plan. A6 through A11 can wait until that stage is accepted. A12 through A15 are confirmations of the defaults above.
