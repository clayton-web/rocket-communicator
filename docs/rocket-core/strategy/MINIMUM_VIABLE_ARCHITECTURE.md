# Minimum viable architecture: Android → Rocket Core → browser execution (t3u §3–§5, §15)

> **DRAFT proposal (WP-GOV-2 Phase D).** This document is conceptual. It authorizes no code, schema, infrastructure or credentials (t3u §20). Repository facts come from a read-only clone (`rocket-communicator`, docs unchanged on current main per the earlier check).

## 1. Shape

```text
Android app (existing A9.0 auth + A9.1 networking)
   │  HTTPS, Supabase JWT Bearer (owner identity)
   ▼
Rocket Core (logical module, ADR-001)
   ├─ the existing Next.js web app (apps/web) exposes the routes: /api/v1/... (new: core turn, read-state, approve/reject, stop)
   ├─ pure decision logic in packages/rocket-core (approval binding, policy, outcome acceptance)
   ├─ Task store: the Communicator Task when property-linked (ADR-002); Core execution records otherwise (see §5)
   ├─ Workflow registry (code-defined, ADR-004): one definition per workflow
   ├─ Executor router: API → deterministic script → deterministic browser → AI browser (t3u §5)
   └─ Telemetry + audit writers (AuditEvent pattern, ADR-021 fields)
   │  server-side only; provider key never leaves server (ADR-019)
   ▼
Browser runner (ONE engine, behind the adapter in BROWSER_EXECUTION_ASSESSMENT §6)
   ├─ deterministic Playwright steps for known actions
   └─ bounded AI step loop (model calls made by Rocket, so tokens are captured)
   ▼
Hosted CDP browser (provider TBD, OTD-01)   [owner-Mac relay: not permitted, BX-10; Q-32]
```

**Where the runner runs (OTD-02).** Vercel functions are short-lived, and browser runs take minutes. The options:

| Option                                                                                                | Additional service under R-D?                                               |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| (a) The runner calls a hosted CDP browser from a background job host                                  | Yes: a job host                                                             |
| (b) A small worker container                                                                          | Yes                                                                         |
| (c) The provider's own long-running session, driven step by step from Core with persisted checkpoints | Possibly none. Each step is a short Core request; feasibility needs a spike |

Any of these needs explicit supersession or authorization of **R-D, "no additional services"**.

## 2. Per-workflow definitions (one engine, many definitions)

Each definition is a code-reviewed module in the registry, not a database row and not a plugin system (R-D). It declares:

- `workflowId`, version, owner-facing name, category (Documents / Touchbase / Ad / Research)
- inputs schema (zod, generated through the contracts pipeline so Kotlin and TypeScript stay in sync)
- execution method per step (`api` | `script` | `browser-deterministic` | `browser-ai`), with a justification wherever a less deterministic method is chosen
- allowed domains, the site profile reference, and site-policy notes (for example, the Craigslist Terms of Use)
- gated steps (consequential actions), each with:
  - an approval prompt template
  - a payload hash spec
  - a deterministic success check
- limits: wall time, steps, pages, AI tokens, cost cap
- deterministic verification rules and `outcome_uncertain` reconciliation reads
- the retention class for outputs (DATA_RETENTION classes; no new retention system)
- the telemetry tags

## 3. Execution-method order and selection

1. **Direct API** where the vendor permits it. Examples: Drive and Sheets (existing Google OAuth patterns), Dropbox Sign API (paid), Touchbase calendar feed (read-only).
2. **Deterministic software**: PDF form fill, proration math, comps statistics, template rendering.
3. **Deterministic browser automation**: Playwright scripts with stable selectors, for known pages.
4. **AI-controlled browser**: only for discovery, variable layouts or unstructured pages. Bounded by limits, and never the executor of a gated step (proposed BX-12: deterministic click and pre-submit read-back; pending Q-33).

**Optimization path (§11).** AI runs record the step traces (selectors and URLs, never raw client content). Repeated stable traces become candidates for conversion to deterministic scripts, under human review.

## 4. Trust boundaries and approval placement

| Boundary                   | Rule                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android ↔ Core             | <ul><li>Authenticated owner JWT</li><li>Android holds no provider or site credentials</li><li>Android shows proposals and status and sends approve, reject and stop</li><li>Polls; no push (D017)</li></ul>                                                                                                                                                                                                   |
| Core ↔ runner              | <ul><li>Core issues a job with the definition version, inputs and limits</li><li>The runner holds no authority</li><li>Gated steps require a **Core-minted, single-use approval token** bound to `(taskId, stepId, payloadHash, expiry)`. Reuses `bindApprovalSnapshot` / `proposalDiffersFromSnapshot` semantics and the hashed, TTL, revocable token pattern already in `apps/web/lib/capability`</li></ul> |
| Runner ↔ browser and sites | <ul><li>All page content is untrusted (prompt-injection controls, BROWSER_EXECUTION_ASSESSMENT §5)</li><li>Domain allowlist</li><li>Credentials filled by provider or secret manager, never shown to the model</li></ul>                                                                                                                                                                                      |
| Core ↔ PM / property data  | **ADR-014 (D4), permanent:** every property write passes a software check of the authoritative property id, user access, organization scope, action permission and relationship. ADR-003 and ADR-005: properties are references `(originApp, kind, externalId)`, never copied rows                                                                                                                            |
| Approval decisions         | Made by the owner on Android and evaluated by deterministic policy (`evaluateApprovalPolicy`). **No AI in approval, permission or verification** (MASTER §6–§7)                                                                                                                                                                                                                                               |
| Autonomy                   | Levels 0–2 only (ADR-008). Every external send, publish, sign or submit needs approval                                                                                                                                                                                                                                                                                                                        |

**Approval flow**

1. The runner reaches a gated step and pauses.
2. Core records a proposal snapshot: the exact recipients, content or field set, and a screenshot reference if retention is allowed.
3. The task moves to `awaiting_approval` and Android displays it.
4. The owner approves.
5. Core re-checks that the snapshot is unchanged and checks ADR-014 when property-linked.
6. Core mints the token. The runner executes the deterministic step once and runs the success check.
7. The result is `completed` or `outcome_uncertain`.

Any payload change invalidates the approval.

## 5. Task model: respecting ADR-002 and property-linked tasks

- **Property-linked work** (for example, a tenancy package for a property) keeps the Communicator `Task` as the system of record. It follows the existing `preparePropertyLinkedTask` flow and the S1-D lifecycle defaults.
- **Workflow execution records** live in a separate Core schema with `organizationId` (ADR-020, ADR-013):
  - an execution, its steps and its approvals;
  - each referencing the Communicator task id when property-linked, otherwise standing alone, for example a market-research request.
- Whether this is a second task table in the ADR-002 sense is **unresolved**, and ADR-020's allowed-tables list also applies. A formal ruling is needed on whether non-property "tasks" (Research) may live only in Core and on naming (OTD-07, Q-29, PSS-14, PSS-17).

## 6. Reuse of existing code

| Existing asset                                                                                                                                                                  | Use in the MVA                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android A9.0 (Google Workspace sign-in via Supabase, encrypted prefs), A9.1 (`OwnerApiExecutor`, Bearer, refresh on 401), task screens and handoff, S3.3 idempotent retry tuple | Android client for core turns, read-state polling and approve/reject/stop (as is, plus new screens)                                                                                                                   |
| `apps/web` route patterns, `lib/observability` (request and correlation ids, safe logging, timing, failure classes), `lib/capability` token pattern                             | New Core routes, telemetry ids and approval tokens                                                                                                                                                                    |
| `packages/rocket-core`: `bindApprovalSnapshot`, `proposalDiffersFromSnapshot`, `evaluateApprovalPolicy`, `acceptSuppliedExecutionOutcome`, instants                             | Approval binding and outcome acceptance. Types are property-task specific (`MaterialPayload {taskDescription, followUpAt}`), so they need **generalizing** to a payload hash over a workflow-defined material payload |
| Prisma `AuditEvent` (org, correlation, request, capability, action, outcome)                                                                                                    | Audit of approvals, gated actions and kill-switch events                                                                                                                                                              |
| `InterpretationRun` (model and policy version)                                                                                                                                  | Precedent for AI run records. It has **no token fields**, so add usage per ADR-021                                                                                                                                    |
| `packages/ai` (OpenAI-compatible)                                                                                                                                               | Model calls for the AI step loop. **It does not capture token usage today** (no usage or prompt_tokens handling found), which must be added                                                                           |
| Contracts pipeline (zod → TS and Kotlin, drift-checked) and four required CI checks                                                                                             | Workflow input and output contracts and Android DTOs                                                                                                                                                                  |
| P1.2 Playwright harness (local-only, DB guard)                                                                                                                                  | Tooling and selectors experience for deterministic browser steps (local tests only)                                                                                                                                   |

## 7. Not in the MVA

- A generic agent framework or plugins (R-D).
- Four separate engines.
- A full desktop VM, unless a workflow proves it needs non-browser software (OTD-08).
- Autonomous sending.
- Dashboards (ADR-021) before the reporting design is authorized.
- Any change to PM write paths outside ADR-014.
