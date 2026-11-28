# ADR-012 — Interface architecture and the initial commercial shell

| Field    | Value                                                                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                                                 |
| Status   | Limited ruling (Phase 0A review, Decision 3)                                                                                                               |
| Approval | Interface architecture and the initial communicator candidate are ruled. Branding and distribution are deferred. Unseen extra provisions are not approved. |

## Approved interface architecture

These seven principles are already established and are not reopened:

1. Rocket Core is the central intelligence and orchestration system.
2. The personal interface may be a richer native Android application.
3. The commercial interface may be a simpler PWA.
4. Both interfaces should use the same underlying Core architecture.
5. Feature parity is not required.
6. Existing communicator functionality should be reused where appropriate.
7. Interfaces must not become the authoritative owners of Core intelligence, memory, or orchestration.

## Initial implementation

The existing communicator is the initial interface and the commercial-shell implementation candidate. A new commercial frontend is not required in order to establish a separate product identity. The communicator may evolve into the commercial Rocket Core interface while it continues to support existing functionality.

This does not block Phase 0 or the three-stage MVP.

## Deferred commercial branding and distribution

These decisions are separate and are not made here:

1. Final customer-facing product name.
2. Whether Rocket Communicator remains a standalone branded application.
3. Whether the commercial shell is branded Rocket Core.
4. Commercial domain names.
5. Customer onboarding experience.
6. Subscription and billing structure.
7. Commercial authentication configuration.
8. Whether the personal and commercial interfaces eventually require separate frontend repositories.
