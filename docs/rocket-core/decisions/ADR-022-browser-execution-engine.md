# ADR-022 — Browser execution engine behind one interface

| Field    | Value                                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Date     | 2026-12-04                                                                                           |
| Status   | Approved in principle — director ruling t184u R2; first adapter limited to local synthetic execution |
| Approval | Architecture only. Not an authorization to run a browser, provision, deploy or spend.                |

## Problem

Rocket Core needs browser execution without a second agent framework, an extra service or a permanent embedding of a browser library in the pure Core package (ADR-001, master document §5).

## Decision

1. There is one browser execution engine behind one execution interface: `execute(workflowDefinition, input, budget)` returns an execution record.
2. The interface type may live in `packages/rocket-core`. Every adapter that imports a browser library lives outside `packages/rocket-core` (ADR-001).
3. The first adapter is self-hosted Playwright (`playwright-core` with Chromium). In WP-RC-A′ it runs only in an isolated executing sandbox against authorized local synthetic fixtures.
4. Successful local Chromium execution is not evidence that the adapter runs on Vercel or inside any Vercel limit. Hosted execution is an unverified question for D-D provisioning.
5. Provider-held sessions are allowed where suitable later. A provider credential is a server-side service credential with its own identity, organization binding, rotation and revocation (ADR-019). WP-RC-A′ uses no provider credential.
6. No separate runner service unless a measured technical need is argued under master document §5 and R-D.
7. Browser-only (OTD-08). No generic agent framework and no orchestration framework (R-D).
8. Each workflow definition declares its instructions, permitted sites and tools, boundary, expected outputs and verification (BX-2). The engine never expands its own permissions.

## Consequences

The first workflow is `synthetic-page-read`. A hosted provider is named only after a spike and an owner decision. Browser budgets are declared per workflow and per execution (BROWSER_CONTROLS §2).
