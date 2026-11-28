# 8. Security and production deployment safeguards

**Proposed gates.** Verified hazards are cited. No production flag, credential, or deploy is changed by this review.

## Verified hazards the design has to absorb

| Hazard                                                                                                                                                                                                     | Evidence                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pushing communicator `main` builds and promotes to production with no inspection gate                                                                                                                      | `docs/DEPLOYMENT.md` § Deploying a commit that is not on `main`; `README.md` § Remote and deployment hazard                                                |
| A Preview deployment is the wrong environment to promote. It lacks production secrets, and promoting it does not rebuild                                                                                   | `docs/DEPLOYMENT.md` same section                                                                                                                          |
| Communicator reminder and owner-event delivery are flag-gated and fail closed unless the flag is the exact string `true`. Documented production posture keeps the send flags off until a staged enablement | `apps/web/app/api/v1/internal/reminders/process/route.ts`; `docs/DEPLOYMENT.md` § Enablement staging                                                       |
| External schedulers are not stopped by an application rollback. The job must be paused separately                                                                                                          | `docs/DEPLOYMENT.md` § Enablement staging                                                                                                                  |
| Migrations are forward-only. Rollback does not unsend mail                                                                                                                                                 | `docs/DEPLOYMENT.md` § Enablement staging                                                                                                                  |
| PM context credentials are bearer secrets. All auth failures look the same to the caller. Rate limits are per instance, in memory                                                                          | `clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md`                                                                                           |
| PM public maintenance create is unauthenticated, rate-limited in process, and has no idempotency key                                                                                                       | `app/api/maintenance/route.ts`; `lib/maintenance/maintenance.service.ts`                                                                                   |
| PM context audit writes are best-effort and must not block the read. That is acceptable for a read. It is not acceptable for a write                                                                       | `docs/pm-context-integration.md` implementation notes                                                                                                      |
| Inspection production deploys from `main` automatically, and marketing rewrites must not be "fixed" by deploying the wrong repo into `rocketlogic`                                                         | `clayton-web/rocket-inspection-app/docs/current-architecture.md`; `clayton-web/rocketlogic/docs/deployment-ownership.md`                                   |
| Two Gmail connections exist: communicator `CommunicationAccount` and PM `ConnectedEmailAccount`. They are different products                                                                               | `packages/db/prisma/schema.prisma`; `clayton-web/rocket-pm-dashboard/prisma/schema.prisma`                                                                 |
| Communicator forbids commercial session-replay analytics                                                                                                                                                   | `docs/SECURITY_AND_PRIVACY.md` § Telemetry. Inspection does use Vercel Speed Insights (`docs/current-architecture.md` § G). Core does not copy that choice |

There is no verified communicator staging environment that holds production-shaped data safely. Inspection has a staging document (`docs/staging-setup.md`). This review did not open that environment.

## Gates before any production write

Stage 1 reads and draft interpretation may be rehearsed against PM's development credential environment (`IntegrationCredentialEnvironment.DEVELOPMENT`, token segment `test`, in `docs/pm-context-integration.md`). Stage 3 cannot start until every row below is true in a Core staging project.

| Gate                        | Requirement                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Separate deployable         | Core is its own Vercel project, or equivalent, with its own database. It is not a route added to communicator `apps/web`, because a push to communicator `main` would ship it to the communicator production domain            |
| Staging project             | Its own URL, its own database, its own `test` PM credential, and no production Gmail tokens. Staging is not a communicator Preview deployment                                                                                  |
| Manifest acceptance         | The capability version running in staging is the version production will run. Production refuses an unknown version                                                                                                            |
| Idempotency rehearsal       | A replayed `pm.maintenance.create` with the same key returns one row. A replay with a different hash returns `409` and creates nothing                                                                                         |
| Ambiguity rehearsal         | Killing the connection after PM commits and before Core reads the body leaves `Command.status = ambiguous`. A second attempt with the same key converges. It does not insert a second maintenance request                      |
| Duplicate-warning rehearsal | Two intentional different keys for similar requests return a PM warning and still require two confirmations. They are not merged by the model                                                                                  |
| Audit rehearsal             | A failed Core audit insert aborts the write. The PM row is absent                                                                                                                                                              |
| Authorization rehearsal     | A read credential calling the write endpoint receives the generic `401`. A wrong `X-PM-Organization-Id` does the same. A personal-scope actor cannot address a commercial organization                                         |
| Confirmation rehearsal      | An unconfirmed command performs no outbound write. A confirmed command whose body was edited after the hash was shown is rejected                                                                                              |
| Flag default                | Production write execution is off until the flag is the exact string `true`, read before any client is constructed. The communicator reminder route is the pattern (`apps/web/app/api/v1/internal/reminders/process/route.ts`) |
| No public intake            | Production configuration has no code path from Core to `POST /api/maintenance`                                                                                                                                                 |
| Secret handling             | PM and communicator credentials are runtime secrets. They are not in the Core repository, not in prompts, and not in audit metadata                                                                                            |
| Log review                  | Staging logs for the rehearsal contain request ids and operation names, and do not contain utterance text, message bodies, or bearer tokens                                                                                    |
| Rollback drill              | Disabling the write flag stops new writes on the next invocation without deleting business rows. In-flight `ambiguous` commands stay ambiguous for a person to reconcile                                                       |
| Owner sign-off              | The decisions in [10-decisions-for-approval.md](10-decisions-for-approval.md) that the stage depends on are recorded as communicator decisions, or as an explicit waiver, before the production flag exists                    |

Stage 2 is read-only and still uses staging first. It does not skip the credential and log gates. It skips the write-specific gates.

## Idempotency and duplicate prevention

Transport idempotency and business duplication are separate, as [03-data-ownership.md](03-data-ownership.md) describes.

- The client generates the key.
- Core stores it before the outbound call.
- The app stores it in the same transaction as the business insert.
- Reminder sends keep their existing server-derived identity. Core does not add a client key to that engine, because communicator law says reminder identity is server-derived (`docs/ARCHITECTURE.md` § Structural rules).

## Failure recovery

| Failure                                                               | Required behaviour                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core crashes before the outbound call                                 | `Command` is `pending` or `awaiting_approval`. Nothing happened in the app. Safe to abandon or continue                                                                                                                                                                                                                  |
| Core crashes after marking `submitted` and the app never saw the call | Replay is safe                                                                                                                                                                                                                                                                                                           |
| App committed and the response was lost                               | Replay with the same key returns the original id                                                                                                                                                                                                                                                                         |
| App returns 500 before its transaction commits                        | `failed`. A new attempt needs a new explicit confirmation if the payload will be sent again, or the same key if the client is retrying the same payload and the app did not store the key. The app contract says the key is stored only with the successful insert, so a pre-commit 500 may be retried with the same key |
| Timeout with no body                                                  | `ambiguous`. Same key only. No parallel "try again" key                                                                                                                                                                                                                                                                  |
| PM returns 401                                                        | `failed`. Do not fall back to the public intake route                                                                                                                                                                                                                                                                    |
| Entity source disappears later                                        | `EntityRef` becomes `source_missing` on the next read. History stays                                                                                                                                                                                                                                                     |

The outbox is a Core table drained by the Core process. Stages 1–3 do not add SQS, Redis, or a second worker service. An external scheduler may wake `POST /internal/schedules/process` the way cron-job.org wakes the communicator (`docs/ARCHITECTURE.md` § Architecture principles). That wake-up decides nothing. If the scheduler is absent, approved writes still work when the person is present. Scheduled workflows simply do not run, which is the safe failure.

## Audit

Each Core `AuditRecord` includes: time, `requestId`, scope, actor id, grant id, operation, capability version, command id, status, and the origin app's request id if it returned one. It excludes: secrets, raw utterances, email bodies, tokens, and full payloads that contain free-text descriptions of someone's home. The maintenance title may be sensitive. The audit stores a hash of the input and the external id, not the description text. The description lives on the PM row, which is the business record.

PM and communicator keep their own ledgers. Core does not write into `AuditEvent` or PM `AuditLog` except by being the caller that causes those apps to write their own rows.

## Deployment boundaries

| System                         | Proposed rule                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Communicator production        | Untouched by Core work. No new routes are required in stages 1–3 if Core calls existing Owner HTTP with a server credential. If a machine credential for the communicator does not exist, adding one is communicator work and needs its own decision. It is not slipped into a Core pull request |
| PM production                  | Gains a write scope and a command route only in a PM change, reviewed there, after stage 3 is approved. The public intake route stays as it is for tenants and is not the Core path                                                                                                              |
| Inspection production          | No change in stages 1–3                                                                                                                                                                                                                                                                          |
| Rocket Logic marketing project | No change. Do not deploy Core into `rocketlogic` (`clayton-web/rocketlogic/docs/deployment-ownership.md`)                                                                                                                                                                                        |
| Databases                      | No shared Postgres between Core and any app. No foreign keys across databases                                                                                                                                                                                                                    |

## Staging versus production data

Staging uses PM's `DEVELOPMENT` credential and a non-production organization. The context contract's environment segment is a label on the credential, not host pinning (`docs/pm-context-integration.md` § Environments). Core staging configuration must pin the base URL itself, so a `live` token cannot be used against production by mistake. Production Core refuses a `test` token, and staging Core refuses a `live` token.

Personal Android builds that talk to Core staging are a separate build flavour. The production Android app does not embed the staging URL.

## What this review did not do

No secrets were read. No Vercel project was changed. No database was migrated. No flag was set. Production deploy ownership for the PM Vercel project `rocket-pm-dashboard-app` remains unverified, as [README.md](README.md) says.
