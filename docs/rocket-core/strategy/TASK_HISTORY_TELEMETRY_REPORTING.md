# Task history, usage telemetry, reporting and memory: conceptual design (t3u §8–§10, §12)

> **DRAFT, conceptual only (WP-GOV-2 Phase D).** This design has no migrations, no schema files and no emitters. It is checked against ADR-002, ADR-007, ADR-013, ADR-020 and ADR-021 (`docs/rocket-core/decisions/ADR-021-ai-telemetry.md`), DATA_RETENTION.md (D113–D115, D162, the 30-day rule) and STAGE1 scope §5.7. Each conflict is flagged ⚠ and has a decision id in OPEN_TECHNICAL_DECISIONS.

## 1. Records (logical entities)

| Entity                                                                                                      | Purpose                                                                       | Key fields (t3u §8 mapping)                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Request**                                                                                                 | An owner instruction as received                                              | <ul><li>`requestId`, `organizationId`, `userId`, `requestedAt`, channel (android)</li><li>**`instructionSummary`**: a _privacy-appropriate_ derived description, such as "Rental comps for a 2-bed condo, area X". It contains no client names, contacts or unit numbers</li></ul>                                                                                                                                              |
| **Task**                                                                                                    | A unit of owner-meaningful work                                               | <ul><li>`taskId`; `parentTaskId` (parent and child links)</li><li>`communicatorTaskId` when property-linked (ADR-002: the Communicator Task stays the system of record; Core holds the reference only)</li><li>`entityRefs` (ADR-005 references)</li><li>`workflowId`, `workflowVersion`, `assignedAgent` (Documents, Touchbase, Ad or Research label)</li><li>`status`, `statusReason`</li><li>`followUps[]`</li></ul>         |
| **Execution**                                                                                               | One attempt to run a task or one of its steps                                 | <ul><li>`executionId`, `taskId`, `parentExecutionId`, `attempt` (retry number), `retryOf`</li><li>`method` (api, script, browser-deterministic, browser-ai)</li><li>`startedAt`, `completedAt`, `durationMs`</li><li>`errorClass` (reuse the `lib/observability` failure classes plus browser classes: auth_expired, blocked_by_site, selector_missing, limit_exceeded, injection_suspected)</li><li>`recoveryAction`</li></ul> |
| **Approval**                                                                                                | A consequential-step decision                                                 | <ul><li>`approvalId`, `executionId`, `stepId`, `payloadHash`, `requestedAt`, `decidedAt`, `decision` (approved, rejected, expired), `decidedBy`</li><li>Snapshot reference (bindApprovalSnapshot pattern)</li></ul>                                                                                                                                                                                                             |
| **Outcome**                                                                                                 | Verified result                                                               | <ul><li>`verification` (deterministic-check id and pass/fail)</li><li>`resultRefs[]`: references such as a Drive file id, the provider request id or a public URL. No copies of documents</li><li>`outcomeKind`: completed-verified, failed or uncertain. AI judgement never yields "verified" (MASTER §6–§7; packages/rocket-core OUTCOME_KINDS)</li></ul>                                                                     |
| **UsageRecord**                                                                                             | Metered consumption, attached to exactly **one leaf execution**               | See §3                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **AuditEvent** (existing communicator model; Core reuses its field pattern in a Core-schema table, ADR-020) | Security audit of approvals, gated actions, kill switch and credential events | Field pattern only. Never derived from telemetry (D113)                                                                                                                                                                                                                                                                                                                                                                         |

⚠ **ADR-002.** Request, Task and Execution for _non-property_ workflows such as Research would be Core-only rows. Ruling needed on whether this counts as a "second task table" and on ADR-020's allowed tables (OTD-07, Q-29, PSS-17).

⚠ **Stage 1 §5.7 and D162.** Raw input is not retained, and manual raw capture is kept for 7 days maximum. Design: keep the raw instruction **only** in the short-lived turn or proposal scope under the existing timers. Persist only `instructionSummary`, generated deterministically where possible or by AI with redaction rules, and show it to the owner (OTD-10).

## 2. Lifecycle states

```text
pending ─► awaiting_clarification ─┐
   │                               ▼
   └──────────────► running ◄── (answer)
                     │  ├─► awaiting_approval ─► running (approved) | cancelled (rejected/expired)
                     │  ├─► [sub-status] awaiting_owner_auth (session expired) ─► running | failed
                     ▼
     completed | failed | cancelled | outcome_uncertain ─► (deterministic reconcile) completed | failed
```

**Rules**

- Terminal states are immutable. Corrections create a new linked task or execution.
- `outcome_uncertain` is never auto-retried for consequential steps.
- S1-D defaults (idle 24h, absolute 7d, proposal 24h) apply to the pre-execution conversation states. Execution limits come from the workflow definition.

## 3. Usage telemetry (t3u §9, ADR-021)

**UsageRecord fields**

| Group                 | Fields                                                                                                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and scope    | `usageId`, `executionId` (leaf), `organizationId`, `userId`                                                                                                                                                                                                                                          |
| AI usage              | <ul><li>`category`: ai_inference, external_api, browser_time or infra_allocation</li><li>`provider`, `model`, `purpose`</li><li>`inputTokens`, `outputTokens`, `cachedTokens`, `reasoningTokens`</li><li>`otherUsage` (a keyed map of provider-reported categories)</li><li>`requestCount`</li></ul> |
| API and browser usage | `apiUnits` (with unit type); `browserSeconds`                                                                                                                                                                                                                                                        |
| Cost                  | `cost`, `currency`, `pricingBasisId`                                                                                                                                                                                                                                                                 |
| Classification        | <ul><li>**`measurementClass`**: one of `reported`, `estimated`, `allocated`, `unavailable`, set **per field group**</li><li>`isRetry` (copied from the execution, so retry consumption can be filtered)</li><li>`deterministicOrAi`</li></ul>                                                        |

**Measurement rules**

- **Unknown is NULL with class `unavailable`. Never 0.** Reports show "n/a" and count the records with missing data.
- Tokens are `reported` only when they come from the provider's response usage object. Today `packages/ai` does **not** capture usage, so it must be added.
- Browser seconds are `reported` when the provider's usage or billing API returns them per session. Otherwise they are `estimated` from session start and stop timestamps.
- Cost is `reported` only when the provider returns a cost. Otherwise it is `estimated` as units × the `pricingBasis` rate.
- Infrastructure costs (VM, job host, plan fees) are `allocated` by a declared rule, for example the monthly fee pro-rated by browser seconds.
- Every report states which measurement classes it mixed.

**PricingBasis (versioned)**

- Fields: `pricingBasisId`, provider, SKU or model, unit, rate, currency, `effectiveFrom`, `effectiveTo`, source URL, retrieved date.
- Changing a rate creates a new version and never edits an old one.
- Recalculated reports state which basis they used.

**No double counting**

- Usage attaches only to **leaf** executions.
- Task totals are the sum over the execution tree.
- Agent, workflow and user totals group tasks by their own attributes, never by summing totals that already overlap.
- An agent-to-agent hand-off creates a child task, not a copy of usage.
- Retries are separate executions, so their consumption is attributed and filterable (`isRetry`).
- Allocated infrastructure goes in its own rows in the `infra_allocation` category, never added into an AI row.

_Proposed fixes for cost aggregation (ADV-E-008; not adopted):_

- An execution kind for Core turns (interpretation, clarification, report interpretation), so every AI call has a leaf, including requests that never start a workflow.
- `infra_allocation` rows attach to a period or allocation key, not to an execution.
- Task-tree rollup: parent total = own executions + child task totals; per-agent grouping uses executions, never task totals.
- Owner-wait sub-states (`awaiting_owner_auth`, `awaiting_approval`) pause the workflow wall-time limit and carry their own expiry, leading to `cancelled` (ADV-E-023).

**Aggregation dimensions**: task, agent, workflow, user, provider, model, method and date range (in the owner's time zone).

⚠ **ADR-021 says "no production emitter" in Phase 0, and under DATA_RETENTION (D113) telemetry answers "is the application working properly?"**, short-lived and never promoted. t3u §9 and §12 need **cost and performance telemetry** as a durable, reportable category. Proposal: a distinct "usage and cost ledger" class with its own retention rule, metadata only, and not used as audit or business records. This needs explicit authorization superseding the ADR-021 Phase 0 limit and a classification ruling on operational telemetry (D113; OTD-11).

## 4. On-demand reporting (t3u §10)

**Design**

1. Android sends a natural-language report request as a Core turn.
2. **AI interprets only.** It maps the request to one entry in a fixed **report catalogue** and extracts parameters (date range, agent, workflow and so on), returning schema-validated JSON. Rules:
   - No free-form SQL generation.
   - Ambiguity moves the task to `awaiting_clarification`.
   - Under U-5/K5 this needs approved AI safety limits. Fallback: show the catalogue as tappable options, with no AI.
3. **Deterministic query templates** run against the records under org and user scope, with parameterized SQL or Prisma.
4. **The AI explains**, given only the aggregated result rows (for example totals and the top five), never the raw history (t3u §10). Numbers in the reply are rendered from the result data, not retyped by the model.
5. Every report shows its measurement-class mix and missing-data counts.

**Initial catalogue (first milestone)**

| Report                               | Answers                                                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `tasks_in_range`                     | What tasks did I ask for yesterday?                                                                                          |
| `outstanding_tasks`                  | What is still outstanding?                                                                                                   |
| `failed_tasks`                       | Which failed, and why? (by error class)                                                                                      |
| `ai_spend_in_range`                  | How much have I spent on AI this month? (Scope stated in the report: Rocket-recorded usage only, not other AI subscriptions) |
| `tokens_in_range`                    | How many tokens this week?                                                                                                   |
| `cost_by_workflow` / `cost_by_agent` | Includes "What does Touchbase cost me?"                                                                                      |
| `slowest_tasks`                      | Which take longest? (by duration)                                                                                            |

**Later**:

- success and failure rates, retry frequency, cost per completed task, trends;
- automation candidates and before/after comparisons (OPTIMIZATION_STRATEGY);
- "time saved", which is always labelled **estimated** and needs owner-supplied manual-time baselines.

No dashboard is needed (ADR-021, t3u §10).

## 5. Memory and retention categories (t3u §12, ADR-007 hybrid)

| Category                       | Examples                                                                        | Retention (proposal; aligned with DATA_RETENTION)                                                                                                                                                            | Access                                | Redaction                                                                                                                                                                                                                                                                                                             | Deletion                            |
| ------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Conversational context         | Current turn and clarifications                                                 | S1-D: idle 24h, absolute 7d; manual raw capture at most 7 days (D162)                                                                                                                                        | Owner and Core runtime                | Not exported                                                                                                                                                                                                                                                                                                          | Timer purge                         |
| Durable user preferences       | "Unfurnished comps with links", "show wording before edits", initials placement | Until changed or deleted (ADR-007 allow-list). Each entry records its source and date                                                                                                                        | Owner (view, edit, delete); Core      | No client data inside preferences                                                                                                                                                                                                                                                                                     | Owner-initiated; on account removal |
| Reusable workflow knowledge    | Workflow definitions, selectors, site policy, step traces                       | Versioned in code or registry, kept while in use                                                                                                                                                             | Engineering and Core                  | Traces store selectors and URLs **without** query strings carrying personal data; no page text. _Proposed (ADV-E-010; Q-34):_ store route templates only (path parameters such as addresses, MLS numbers or document ids replaced by placeholders) and non-text selectors; classify traces as telemetry for retention | Superseded by version               |
| Business records               | Leases, ads, CMAs, Communicator Tasks                                           | Stay in their **systems of record** (Drive, PM, Communicator, signing vendor). Core keeps references                                                                                                         | Per source system plus ADR-014 checks | Core never duplicates the content                                                                                                                                                                                                                                                                                     | Per source-system policy            |
| Operational task history       | Request, Task, Execution, Approval and Outcome metadata                         | ⚠ Metadata kept beyond the Communicator 30-day visibility rule so history and reports work. Content fields (summary, follow-up text) scrubbed per the 30-day rule. Proposal: 13 months for metadata (OTD-12) | Owner; org-scoped                     | Summary is privacy-appropriate by design                                                                                                                                                                                                                                                                              | Scheduled purge; owner request      |
| Security audit records         | AuditEvent                                                                      | Existing audit retention. Never rewritten (D113)                                                                                                                                                             | Restricted                            | No tokens or credentials (D114)                                                                                                                                                                                                                                                                                       | Superseded, not edited              |
| Cost and performance telemetry | UsageRecord, PricingBasis                                                       | ⚠ New ledger class (OTD-11). Proposal: 13 months of detail, then monthly aggregates only                                                                                                                     | Owner                                 | Metadata only. No prompts or bodies (ADR-021)                                                                                                                                                                                                                                                                         | Scheduled                           |

**Never retained** (t3u §12; D114, D115; RCA#813 §5)

- Credentials and authentication tokens.
- Raw client information kept "for optimization".
- Complete browser recordings or session replay.
- Full prompts and message bodies.

Short-lived screenshots for an approval snapshot or a failure diagnosis need a stated purpose, a TTL (proposal ≤ 7 days) and access control (OTD-13).

Provider-side retention must also be configured or minimized (for example, Steel's 7 or 14 day session data, and any provider session recordings).
