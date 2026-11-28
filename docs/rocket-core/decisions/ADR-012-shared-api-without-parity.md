# ADR-012 — One Core API; the commercial PWA is a new shell

| Field    | Value                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                            |
| Status   | Approved in principle — subject to text verification                                                                                  |
| Approval | Batch ruling. Not unconditional approval of unread text. Text checked against the master document and the eight verification bullets. |

## Problem

Master document §22–§24 require one shared foundation, a richer personal Android client, and a commercial PWA that reaches the same business outcomes without native screen capture. Feature parity is not required.

## Alternatives

1. Treat Rocket Inspection as the commercial PWA and route field drafts through Core.
2. Treat the PM dashboard web app as the commercial PWA.
3. Define one Core HTTP API. Android is the personal client. A new online PWA is the commercial client. Inspection and PM remain applications.

## Recommended approach

Alternative 3. Inspection is a verified offline-first PWA (`clayton-web/rocket-inspection-app/README.md`, `docs/current-architecture.md`). The communicator web app is a companion, and tests reject a service worker (`apps/web/__tests__/p1-5-recipient-connectivity.test.tsx`). Neither is the commercial conversation shell described in §24.

## Rationale

Putting Core on the inspection draft path fights the frozen offline model. Using the PM dashboard as the shell makes Core a page inside the system of record. §4 says interfaces do not own intelligence, and applications stay independently usable.

## Dependencies

None for the contract. A UI build is deferred past stage 1 unless the owner wants the PWA in the first demonstration. Stage 1 can be shown from Android or a minimal internal client.

## Consequences

The API carries `clientProfile`. Native screen capture is not a backend assumption (§23). The PWA uploads screenshots and documents instead (§24).

## Text verification

The commercial shell identity (a later online PWA, not the inspection app and not the PM dashboard) was in the original ADR and matches master document §§22–24 plus the inspection app's offline-first constraint. It does not delay the three-stage MVP. No separate ruling restated that identity. It stays inside the batch. If the director wants it split out, it is listed in [OPEN-DECISIONS.md](../OPEN-DECISIONS.md) as optional confirmation, not as a blocker.
