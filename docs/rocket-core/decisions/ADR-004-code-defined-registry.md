# ADR-004 — Capability registry starts as code, not a marketplace

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §8 requires a registry and says it may be a lightweight code-defined registry. A dynamic plugin marketplace is explicitly out.

## Alternatives

1. Database-backed registry with runtime registration APIs.
2. A versioned TypeScript (or equivalent) module that lists capabilities and their contracts.
3. Ad hoc calls scattered through orchestration code, with no registry.

## Recommended approach

Alternative 2 for Phase 0 and stages 1–3. Each entry has the fields in §8. Unknown operations fail closed.

## Rationale

Two real capabilities exist for stage 1: communicator capture and accept, and PM context resolve. A marketplace has nothing to register dynamically.

## Dependencies

None to write the contract. ADR-001 to place the module.

## Consequences

Adding a capability is a reviewed code change. That is the right cost until several applications are live.
