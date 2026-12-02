# 1. Revised system architecture

Governing source: [MASTER_ARCHITECTURE.md](../MASTER_ARCHITECTURE.md) §2–§5. Decisions: ADR-001 through ADR-005. All Proposed.

## Recommendation

Four logical layers. One Core module. Applications keep their databases. Interfaces share the Core API and do not share screens.

```text
Layer 1  Interfaces
         Personal Android | Commercial PWA (later) | Communicator screens
         Voice, share, screenshots, documents (later)

Layer 2  Rocket Core module
         Conversation, intent handoff, context, entity links, memory,
         registry, workflow state, approvals, schedule intents, audit

Layer 3  Integration adapters
         Code-defined capabilities. Auth, validation, idempotency,
         normalized errors. No plugin marketplace.

Layer 4  Applications, still usable alone
         Communicator (tasks, recipient reminders)
         PM dashboard (properties, tenancies, maintenance)
         Inspection (offline drafts, submitted reports)
         Later: schedule, research, docs, email, and others (§4)
```

**Treatment**

| Component                                          | Treatment                                                       |
| -------------------------------------------------- | --------------------------------------------------------------- |
| Four-layer boundary                                | Implement now, as package boundaries and forbidden imports      |
| Separate Core server, database host, or repository | Defer until ADR-001's extraction triggers are met               |
| Conversational orchestration for stage 1           | Foundational contract only now                                  |
| Property management as the only domain             | Defer as a boundary. It is the first domain, not the model (§3) |

## What changed from the previous draft in this pull request

The previous draft required a separate Vercel project before any code. §5 prefers a modular monolith and forbids permanent embedding. ADR-001 is the reconciliation: a hard module boundary now, a split only when protection, scale, or operations require it. Production safety is ADR-015, not an extra service.

## Verified baseline the target sits on

The communicator is one Next.js host. `packages/domain`, `packages/db`, and `packages/ai` are libraries (`docs/ARCHITECTURE.md` § Package layout). Android calls that HTTP API and does not write business rows itself (`docs/ARCHITECTURE.md` § Component map). There is no Core service.

The PM file `lib/integrations/rocket-core/client.ts` is a stub for properties, people, and leases. It is not this architecture (ADR-011).
