# 1. Revised system architecture

**Proposed.** This document does not change communicator product law. Conflicts with that law are listed in [10-decisions-for-approval.md](10-decisions-for-approval.md).

## Verdict

Rocket Core is one backend service with a modular interior. Android and a commercial conversational PWA call it. Existing Rocket apps remain the systems of record for their own business rows and expose operations through a capability registry. Core stores coordination, workflow state, memory, and entity links. It does not become a second property database, a second task database, or a cluster of microservices.

## Verified shape today

There is no Rocket Core service.

The communicator is one Next.js application on Vercel. `apps/web` is the HTTP host, the capability runtime, and the worker host. `packages/domain`, `packages/db`, and `packages/ai` are libraries in that same deployment, not separate services (`docs/ARCHITECTURE.md` § Package layout and § System shape). Android calls that same HTTP API and does not write business rows to Supabase (`docs/ARCHITECTURE.md` § Component map). The web app is a companion, not a PWA: recipient connectivity tests reject a service worker (`apps/web/__tests__/p1-5-recipient-connectivity.test.tsx`).

Communicator product law assigns canonical Task truth, shared intelligence, synchronization, Gmail, Recipient assignment, and follow-through to "the Rocket backend", which today is that Next.js host (`docs/PROJECT_CONSTITUTION.md` § What Rocket is; `docs/ARCHITECTURE.md` § Ownership and reuse map). A separate platform needs a documented need under the simplicity principle (`docs/PROJECT_CONSTITUTION.md` § Architecture Principles, item 7). This review treats the owner's request for an independent Core as that need, and still requires an explicit decision before any code moves.

The PM dashboard already contains a stub it calls Rocket Core. `RocketCoreClient.getPropertySummary` returns "Rocket Core client not wired (Phase 0 stub)" and the comment says the facade is for "Rocket PM Core (properties, people, leases)" (`clayton-web/rocket-pm-dashboard/lib/integrations/rocket-core/client.ts`). `RemoteEntityRef.system` includes `"rocket-core"` as if properties lived there (`clayton-web/rocket-pm-dashboard/lib/integrations/types.ts`). That stub points the opposite direction from this architecture: Core must not own properties, people, or leases.

The only verified PWA in the family is Rocket Inspection: offline-first Next.js, service worker, IndexedDB drafts, Supabase for submitted inspections (`clayton-web/rocket-inspection-app/README.md`, `docs/current-architecture.md`). Rocket Logic is a marketing site that rewrites `/inspection/*` and `/dashboard/*` to other projects (`clayton-web/rocketlogic/README.md`, `docs/deployment-ownership.md`, `lib/products.ts`). No repository shows Android and that PWA sharing a backend.

## Target shape

```text
Personal Android                         Commercial conversational PWA
(device capture, Tasks UI)               (online shell, no device parity)
        \                                   /
         \                                 /
          +---- Rocket Core (one service) ----+
          |  conversation, memory, registry   |
          |  entity links, workflow state     |
          |  schedule intents, audit          |
          +-----------------+-----------------+
                            | capability calls (HTTP)
          +-----------------+-----------------+
          |                 |                 |
   Communicator        PM dashboard      Inspection
   Tasks, reminders,   properties,       inspections
   recipients          tenancies,        (local-first;
                       maintenance       cloud on submit)
```

Core is logically independent: its own process, its own database, its own deploy. Conversation clients never read another app's database. Capability apps never read Core's memory or workflow tables.

### Interior modules

These are modules in one deployable, separated later only when a measured reason exists.

| Module          | Responsibility                                                                                               | May do I/O                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `domain`        | Autonomy checks, link-confirmation rules, idempotency comparison, schedule eligibility, workflow transitions | No                                                |
| `registry`      | Capability definitions: inputs, outputs, risk, scopes                                                        | Reads the registry tables                         |
| `conversation`  | Session and working context                                                                                  | Yes, Core database                                |
| `memory`        | Capture, validation state, retrieval filters                                                                 | Yes, Core database                                |
| `resolution`    | Turn hints into entity-link candidates by calling read capabilities                                          | Yes, outbound HTTP                                |
| `orchestrator`  | Workflow instances and steps. Conventional software                                                          | Yes, Core database and outbound HTTP              |
| `schedule`      | When a workflow step is due. Does not deliver a notification                                                 | Yes, Core database                                |
| `delivery-port` | Asks a registered capability to deliver. Holds no mailbox                                                    | Outbound HTTP only                                |
| `audit`         | Append-only record of commands, denials, and provider outcomes                                               | Yes, Core database                                |
| `ai`            | Interpretation, ranking of unstructured text, draft wording                                                  | Model call only, outside any database transaction |

The transaction boundary matches a rule the communicator already paid for: the model call stays outside the database transaction (`docs/ARCHITECTURE.md` interpretation notes for the shared interpretation service; `packages/db/README.md` describes the same split). Core copies that rule. It does not import `@aicaa/ai`.

### What each party owns

| Concern                                                          | Owner in the target                                                                                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Conversation, working context, durable memory                    | Core                                                                                                                                       |
| Which app operation exists, and how risky it is                  | Core registry, populated by the app's published manifest                                                                                   |
| Whether this actor may run that operation at this autonomy level | Core grants, checked again by the app on the write                                                                                         |
| Workflow state that spans apps                                   | Core                                                                                                                                       |
| When a cross-app workflow should wake                            | Core schedule                                                                                                                              |
| Task, suggestion, recipient, reminder schedule, capability link  | Communicator database                                                                                                                      |
| Property, unit, tenancy, maintenance request, leasing records    | PM dashboard database                                                                                                                      |
| Inspection draft and finalized inspection                        | Inspection app (device first, then its Supabase project)                                                                                   |
| Accounting ledger                                                | Buildium, if connected. PM's Buildium client defaults to read-only (`clayton-web/rocket-pm-dashboard/lib/integrations/buildium/config.ts`) |
| Sending a Task reminder email                                    | Communicator reminder transport, woken by its own worker                                                                                   |
| Sending a PM or inspection notification                          | That app, when a delivery capability exists                                                                                                |

### Clients without feature parity

Both conversation clients use one Core HTTP API and one command envelope ([04-integration-contract.md](04-integration-contract.md)). Each request names a client profile: `personal-android` or `commercial-pwa`. Core filters registry results to operations enabled for that profile.

Verified Android-only behaviour that the PWA is not required to copy:

- Google Messages notification intake and Messages Review (`docs/ARCHITECTURE.md` Messages Review notes; `docs/WORKFLOWS.md` §3).
- Gmail Review with Rocket on the device (`docs/ARCHITECTURE.md` S7 notes).
- Secure device session and capture retry (`docs/ARCHITECTURE.md` Android notes).

Verified communicator web behaviour that is not the commercial PWA:

- Owner task administration and the recipient page `/c/[token]` (`docs/ARCHITECTURE.md` § Package layout).
- Explicit rejection of service-worker business caching in tests (`apps/web/__tests__/p1-5-recipient-connectivity.test.tsx`).

The commercial PWA is a proposed shell. Inspection is a verified PWA and a proposed capability app, not the default identity of that shell. See approval item A1.

### Entity resolution, not a property column

Property-linked task capture is the first use of a general resolver. A conversation produces candidates. Each candidate is an `EntityRef`: originating app, kind, and that app's id. Core stores the link and the human confirmation. It stores a display label and a fetch time for the UI. It does not store rent, lease dates, inspection answers, or maintenance status as truth.

The first kinds are the ones PM can already resolve or already stores: `property`, `unit`, `tenancy`, `tenancy_contact` (`clayton-web/rocket-pm-dashboard/docs/pm-context-integration.md`; `prisma/schema.prisma` models `Property`, `Unit`, `Tenancy`, `TenancyContact`). Later kinds (owner, buyer, listing, contractor, document, inspection) wait until the originating app exposes a read capability. PM has no Owner model (`docs/pm-context-integration.md` § Known v1 limitations). A contractor is a free-text `assignedVendorName` on `MaintenanceRequest`, not an entity (`prisma/schema.prisma` model `MaintenanceRequest`).

### Scheduling is not delivery

Core's schedule module decides that a workflow step is due and records a `ScheduleIntent`. A separate delivery port performs the send by calling a capability, or it records that no delivery capability is registered.

The communicator already separates these concerns, and that separation is the pattern to keep:

- Task reminder processing is `POST /api/v1/internal/reminders/process` (`apps/web/app/api/v1/internal/reminders/process/route.ts`). With `ENABLE_REMINDER_DELIVERY` unset, the route builds no Gmail transport.
- Owner event mail is a different endpoint, `POST /api/v1/internal/notifications/process`, with different tables, retry rules, and flags (`docs/DEPLOYMENT.md` § Subsystem operations, notification worker). The deployment doc states that one endpoint must not serve both backlogs.

Those engines are Task-scoped and Recipient-oriented. An occurrence without an active external assignment is skipped as `no_active_assignment` (`docs/ARCHITECTURE.md` § Reminder and notification architecture). They are not a general workflow scheduler. Product law says to evolve that reminder domain rather than add a second reminder engine (`docs/ARCHITECTURE.md` § Ownership and reuse map, reminders row).

**Reuse assessment.** Reuse the structural rules: server-derived occurrence identity, mark a provider call before the transport, treat ambiguity as not a success, split "sent" from "schedule updated" into two transactions, fail closed on flags, and keep the external scheduler as a wake-up only (`docs/ARCHITECTURE.md` § Structural rules that survive their originating slice; `docs/ARCHITECTURE.md` § Architecture principles). Do not point Core workflows at `TaskReminderSchedule` or `ReminderDeliveryAttempt` (`packages/db/prisma/schema.prisma`). Do not let Core send Gmail. A Task reminder remains a communicator capability the orchestrator may request after an approval, which then runs inside the existing engine.

### Authority inside a command

1. The conversation client sends an utterance or a confirmed command to Core.
2. Core interprets unstructured text with the AI module, or accepts an already structured command from a button.
3. Core's domain module checks the grant and the capability's risk ceiling.
4. For a read, Core calls the app and stores an audit row.
5. For a write at "approved execution", Core shows the exact payload and waits for an affirmative confirmation of that payload.
6. Core calls the app with an idempotency key. The app repeats its own authorization and writes its own business row.
7. Core stores the command outcome and the external id. A timeout is `ambiguous`, not success, and is not blindly retried.

Passive silence is not approval. That rule is already communicator law (`docs/PROJECT_CONSTITUTION.md` § Owner authority) and stays in force for Core.

## Conflicts

| Topic                        | Verified constraint                                                                                                                                                         | What this proposal does                                                                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where intelligence lives     | One backend inside the communicator host owns shared intelligence (`docs/PROJECT_CONSTITUTION.md` § One canonical domain; `docs/ARCHITECTURE.md` § Ownership and reuse map) | Moves conversation, memory, and cross-app orchestration to a new service. Task rows stay in the communicator until a later decision says otherwise                                 |
| Microservices                | "No microservices, queues, duplicate databases, or premature platforms without a documented need" (`docs/PROJECT_CONSTITUTION.md` § Architecture Principles, item 7)        | One extra service and one extra database, justified only by the independence the owner requested. No queue product and no per-module deployable in the first three stages          |
| "Rocket Core" in the PM repo | Stub client treats Core as the property system of record (`lib/integrations/rocket-core/client.ts`)                                                                         | Rejects that direction. PM remains the property system of record. The stub should later be deleted or retargeted, which is PM work and is not part of this review's implementation |
| Context-free interpretation  | First-pass interpretation must not see PM workspace context or Owner history (`docs/AI_CONSTITUTION.md` § Interpretation)                                                   | Core may attach PM candidates after interpretation, as a separate software step. Feeding memory into the first model call is forbidden until the AI constitution is amended        |
| Becoming a CRM               | Permanent non-goal (`docs/PROJECT_CONSTITUTION.md` § Non-goals)                                                                                                             | Entity refs point at other apps. Core does not gain a buyer or listing database                                                                                                    |

## Assumptions

- The three stages are PM-dashboard stages plus communicator task capture. Inspection is out of those stages.
- "Commercial PWA" means a second conversation shell on Core, not a requirement that inspection's offline editor call Core. Approval item A1 can override this.
- Core can call the PM context API server-to-server. The communicator has no client for that API today: a search of this repo found no `pmctx`, `PM_CONTEXT`, or `context/resolve` references.
- Personal use stays single-operator. Commercial use is organization-scoped because PM rows are organization-scoped (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma` model `Property`, field `organizationId`). How those two tenancy models meet is approval item A2.
