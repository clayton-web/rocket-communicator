# ADR-012 — Interface architecture, initial shell, and restored provisions

| Field    | Value                                                                                      |
| -------- | ------------------------------------------------------------------------------------------ |
| Date     | 2026-11-28                                                                                 |
| Status   | Resolved                                                                                   |
| Approval | Phase 0B/0C/0D ruling. All five provisions retained with the required replacement wording. |

## Approved interface architecture

These seven principles stay established:

1. Rocket Core is the central intelligence and orchestration system.
2. The personal interface may be a richer native Android application.
3. The commercial interface may be a simpler PWA.
4. Both interfaces should use the same underlying Core architecture.
5. Feature parity is not required.
6. Existing communicator functionality should be reused where appropriate.
7. Interfaces must not become the authoritative owners of Core intelligence, memory, or orchestration.

The existing communicator is the initial interface and the commercial-shell implementation candidate.

## Provision 1

Rocket Core exposes a common, versioned application-facing contract for supported clients. This contract may initially be implemented through internal service interfaces and subsequently exposed through an authenticated HTTP API where required. The native Android application is the intended richer personal interface. A commercial PWA is the intended commercial interface, with the existing communicator serving as the initial implementation candidate. Rocket Inspection and Rocket PM remain independently functional specialized applications. A new PWA or separate frontend repository is not required unless justified by product, security or deployment requirements.

## Provision 2

Neither Rocket Inspection nor Rocket PM is designated as the primary commercial Rocket Core conversational interface. Both remain specialized applications that may expose contextual entry points into Rocket Core through approved integration contracts. The existing communicator is the initial commercial-shell candidate.

## Provision 3

Do not introduce Rocket Core as a mandatory dependency within the existing offline inspection draft, autosave or report-generation workflows. Rocket Inspection must retain its established offline and independently functional behaviour. Similarly, the PM dashboard must remain an authoritative property management application rather than becoming the owner of Rocket Core's central orchestration. Optional contextual integrations may be introduced through approved application capability contracts, provided they do not compromise existing workflows, offline operation or authoritative data ownership.

## Provision 4

Rocket Core's client-facing contracts may include a versioned client capability profile describing supported interaction methods and presentation capabilities. Native screen capture, Android assistant integration and device-specific functionality must not be assumed by the Core backend. The commercial PWA may submit screenshots, documents, shared content and other supported input through standard upload or sharing mechanisms. Equivalent business outcomes should be supported where practical without requiring interface feature parity.

Security requirements: client profile information must not grant privileges; client-supplied profiles and capability claims are untrusted input; authentication and authorization remain server-enforced; client profile metadata must not expose unnecessary device or personal information; Core must handle absent, unsupported or older client profiles safely.

Timing: define the logical client capability contract now if necessary; do not build a comprehensive client capability negotiation system during Phase 0. "clientProfile" is an acceptable implementation option, not a mandatory finalized field name.

## Provision 5

Do not initiate a new commercial frontend or substantial UI redesign during Phase 0. Stage 1 should preferentially reuse the existing communicator or another existing user-facing interface, with only the minimum changes necessary to demonstrate conversational property-linked task capture. A minimal internal client may be used for early integration testing and technical demonstrations. Stage 1 is not considered operationally complete until an authorized user can perform the approved workflow through a usable interface, receive an accurate execution confirmation and continue the relevant conversation. A full commercial PWA redesign, advanced Android assistant integration and public customer onboarding remain deferred.

## Deferred commercial branding and distribution

These eight decisions remain separate and do not block Phase 0 or the three-stage MVP:

1. Final customer-facing product name.
2. Whether Rocket Communicator remains a standalone branded application.
3. Whether the commercial shell is branded Rocket Core.
4. Commercial domain names.
5. Customer onboarding experience.
6. Subscription and billing structure.
7. Commercial authentication configuration.
8. Whether the personal and commercial interfaces eventually require separate frontend repositories.
