# ADR-011 — The PM stub named Rocket Core is not this platform

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

`StubRocketCoreClient` describes "Rocket PM Core (properties, people, leases)" and returns "Rocket Core client not wired" (`clayton-web/rocket-pm-dashboard/lib/integrations/rocket-core/client.ts`). `RemoteEntityRef.system` includes `"rocket-core"` (`lib/integrations/types.ts`). Email context links still document that shape (`docs/email-thread-context-links.md`). This platform does not own those records (ADR-003, master document §9).

## Alternatives

1. Implement the stub by giving Core a property database.
2. Rename the stub to a PM-local property reader, and stop using `rocket-core` as a system id for PM rows. Preferred links stay `source: "pm"`.
3. Leave the names and document the collision forever.

## Recommended approach

Alternative 2, as a small change in the PM repository after approval. No behavior change is required for the stub, because it is unwired.

## Rationale

Alternative 1 reverses the source-of-truth rule. Alternative 3 will cause the next agent to "wire Rocket Core" by copying properties.

## Dependencies

Confirmation that no production data uses `system: "rocket-core"` links. **Unverified.** The code treats them as legacy (`docs/email-thread-context-links.md`).

## Consequences

The name Rocket Core is reserved for the orchestration platform. PM keeps its own property service.
