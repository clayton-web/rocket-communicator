# Phase 0G implementation proposal

**Proposal — Not Authorized for Implementation**

Preparation only. Clayton authorized this document on 2026-12-01. The authoritative scope of the proposal is [../rulings/PHASE_STAGE1_REVISED_SCOPE_RULING.md](../rulings/PHASE_STAGE1_REVISED_SCOPE_RULING.md) §5 and §6. This file does not repeat those prohibitions except where a proposed file would violate one.

## 1. Decision requested

Accept or reject this proposal as the Phase 0G implementation plan. Acceptance would still not authorize implementation. The requested later implementation is a pure `@aicaa/rocket-core` package: typed orchestration and strict approval policy, with tests, and no route, database, model provider, or business write.

## 2. Architectural references

- Master §§4, 5, and 6. Modular monolith. Software first.
- [ADR-001](../decisions/ADR-001-logical-module-first.md). Package `packages/rocket-core`. No UI, Android, PWA, or database imports. Automated import check.
- [ADR-006](../decisions/ADR-006-memory-versus-context-free-interpretation.md). First model result is supplied already context-free. This package does not call a model.
- [ADR-020](../decisions/ADR-020-core-schema.md). No migration in this phase.
- Working scope [../STAGE1_ANDROID_COORDINATOR_SCOPE.md](../STAGE1_ANDROID_COORDINATOR_SCOPE.md) §2.1, §5.6, §5.7, and §12. Lifecycle durations are supplied policy inputs.
- Revised ruling §6. The exclusions there are mandatory for this phase.

## 3. Proposed approach

### A. Baseline

| Item                               | Verified value                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Branch this proposal is written on | `cursor/phase0g-proposal-draft-9a28`, parent `03d55381b9251037d16f3a0904988ab256fc1fc6`                           |
| PR #1 head, not moved              | `ab0912503e5201eb99d1406db2439154d355792c`                                                                        |
| `main`                             | `7f6bf2f5e6eae8af48619db2a62f7996d98f3024`                                                                        |
| Packages present                   | `packages/domain`, `ai`, `db`, `contracts`, `ui`, `eslint-config`, `typescript-config`. No `packages/rocket-core` |
| Workspace                          | `pnpm-workspace.yaml` already includes `packages/*`                                                               |

`packages/domain` is the business state machine (`task-suggestion.machine.ts`, `task.machine.ts`), not a Core module. It has no runtime dependency on `packages/db`. Its `package.json` dev-depends on `@aicaa/contracts` for tests. `eslint.config.mjs` only spreads `@aicaa/eslint-config/next`. No forbidden-import rule was found there. ADR-001's automated check is not implemented yet.

Reusable pure code, read for this proposal:

- `packages/domain/src/types/timestamps.ts` (`UtcInstant`) and `types/actor.ts` (`Actor`). Style to copy, not a runtime import. See deviations.
- `packages/domain/src/concurrency/etag.ts` (`assertMatchingPrecondition`). Same.
- `packages/domain/src/handoff/idempotency.ts`. Pure function: the caller supplies any existing row. Pattern only.
- `packages/domain/src/errors/domain-errors.ts`. Typed failure style.

Proposed placement: `packages/rocket-core`, name `@aicaa/rocket-core`. Known CI fact: on the PR #1 baseline, Domain tests and Android SDK setup fail, and Web is skipped. Those failures are fixed on PR #2 and are not part of this proposal. Implementation MUST NOT start until the revised ruling §8 baseline is accepted.

### B. Package boundaries

Proposed tree:

```text
packages/rocket-core/
  package.json
  tsconfig.json
  tsconfig.build.json
  eslint.config.mjs
  vitest.config.ts
  src/index.ts
  src/interpretation.ts
  src/orchestration.ts
  src/proposal.ts
  src/approval.ts
  src/policy.ts
  src/outcomes.ts
  __tests__/orchestration.test.ts
  __tests__/approval.test.ts
  __tests__/boundaries.test.ts
```

| Layer               | Responsibility                                                                         |
| ------------------- | -------------------------------------------------------------------------------------- |
| `interpretation.ts` | Types for a supplied interpretation result. No provider                                |
| `orchestration.ts`  | Capability choice, clarification decision, proposal construction from supplied context |
| `proposal.ts`       | Immutable proposal value and canonical hash input                                      |
| `approval.ts`       | Strict confirmation checks against that value                                          |
| `policy.ts`         | Supplied lifecycle and safety limits. No defaults read from the environment            |
| `outcomes.ts`       | Typed success, rejection, and failure                                                  |

Allowed direction: `apps/web` and later adapters MAY depend on `@aicaa/rocket-core`. `@aicaa/rocket-core` MUST NOT depend on `apps/*`, `@aicaa/db`, `@aicaa/ai`, `@aicaa/ui`, Prisma, or Next.

Enforcement, proposed because none exists today: `eslint.config.mjs` `no-restricted-imports` for those packages, plus `__tests__/boundaries.test.ts` reading `src/**/*.ts` for the same specifiers and for `process.env`. The repo already runs ESLint and Vitest on `packages/domain`. This reuses those tools. It does not add a new framework.

### C. Pure Core responsibilities

Minimum types and functions:

- Interpretation input and result, including capability id, property reference text, task description, and date reference. The result is supplied.
- Capability identification from that result, including unsupported capability as a typed rejection.
- Orchestration decision: clarify, propose, or fail.
- Clarification requirement when property resolution is ambiguous or missing.
- Action proposal: property id chosen by the caller from authorized records, material payload, version, content hash, expiration instant.
- Deterministic policy evaluation from `policy.ts` and an explicit `now`.
- Approval requirement: the checks in `approval.ts`. Executing a write is outside the module.
- Outcomes: success, rejection, failure. No thrown control flow for expected policy rejection.

`TaskSuggestion` is not reused as the Core proposal. It has no property id, content hash, or confirmation expiry (`packages/domain/src/entities/task-suggestion.ts`). Importing it would make the pure module depend on the legacy contract.

### D. Outside the module

HTTP, Android presentation, authentication, property retrieval, model calls, persistence, business execution, feature flags, notification delivery, runtime configuration, and logging stay in adapters. The module receives values and returns values. Revised ruling §5.2 D is the list.

### E. Determinism

Every decision function takes `now: string` and a `PolicyConfig` argument. `PolicyConfig` carries the configurable durations from scope §5.7 (conversation idle, absolute life, proposal validity) and the pre-pilot safety limits once those limits exist. Tests pass fixed instants. The module MUST NOT call `Date.now`, read `process.env`, or open a clock. Expiration is `now` compared with the supplied deadline.

### F. Strict approval policy foundation

`approval.ts` validates: actor id, organization id, proposal id, version, capability, action type, resolved property id, material payload hash, expiration against `now`, and a pending status flag supplied by the caller. Mismatch, expiry, or a material override is a typed rejection. No HTTP type, no Prisma type, no task-create function. The future route MUST use these rules and then the shared execution mechanism. This package does not call `approveTaskSuggestion` or `persistApproveTaskSuggestion`.

### G. Testing strategy

Vitest, same as `packages/domain`. Cases required by revised ruling §5.2 G:

- Same supplied interpretation result and `now` produce the same decision.
- Supported and unsupported capabilities.
- Missing required information.
- Ambiguous property references.
- Clarification versus proposal.
- Structured proposal generation.
- Approval policy, including hash and version mismatch.
- Proposal expiration at the supplied `now`.
- Invalid or inconsistent inputs.
- Typed failure outcomes.
- Forbidden imports and `process.env`, via the boundary test.
- No test starts a network server, a database, or a model client.

### H. Implementation scope

| Change                                                                                                               | Justification                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| New `packages/rocket-core/**` as in §B                                                                               | The ADR-001 package. No existing package can take this without importing legacy suggestion types or a database |
| `package.json` devDependencies: `typescript`, `vitest`, `eslint`, `@aicaa/eslint-config`, `@aicaa/typescript-config` | Same dev tools `packages/domain` already uses. No runtime dependency                                           |
| Root `pnpm-workspace.yaml`                                                                                           | No edit. `packages/*` already matches                                                                          |

No application file, route, workflow, or migration is in the proposed change list. Existing code stays untouched.

Excluded: everything in revised ruling §6, plus a generalized workflow engine, multi-agent types, and a second approval write path.

Rollback: delete `packages/rocket-core`. Nothing else would reference it until a later authorized adapter.

## 4. Verified supporting evidence

- `pnpm-workspace.yaml` includes `packages/*`.
- `packages/domain/package.json` has no runtime dependency on `@aicaa/db`.
- `packages/domain/eslint.config.mjs` has no `no-restricted-imports` entry.
- `TaskSuggestion` fields were read in `packages/domain/src/entities/task-suggestion.ts`.
- `packages/domain/src/handoff/idempotency.ts` is a pure evaluator. It is handoff-specific and is not proposed as a Core import.
- Scope §5.5 records the approve transaction and the HTTP 409 replay. This proposal does not add idempotency storage.

## 5. Contradictions, risks, and deviations

Reviewed: ADR-001, ADR-006, ADR-020, master §§4 and 5, revised ruling §§5 and 6, scope §12.

No ADR conflict is claimed. Deviation, stated rather than hidden: Core types are not imported from `@aicaa/domain`, because that entity cannot represent the strict proposal and a dependency the other way would couple business tasks to Core. The deviation is duplication of a timestamp alias, not of execution.

Risk: implementing on the current PR #3 baseline inherits red Domain and Android checks. Revised ruling §8 says not to start implementation on an unaccepted baseline.

Risk: a later adapter imports Core and also calls the legacy approve route for a strict proposal. The bypass rule is Stage 1, not this package. This package cannot enforce the HTTP route.

## 6. Unresolved decisions

- Architectural acceptance of this proposal.
- The repository baseline on which implementation is allowed to start.
- Numeric pre-pilot safety limits. The policy type SHOULD carry them, but the numbers are not chosen here.
- Whether a later Stage 1 change to `persistApproveTaskSuggestion` is required. Out of this phase. Scope §5.6 is the checklist.

## Director conditions (ruling §4)

Authoritative text: [../rulings/PHASE0G_PROPOSAL_RULING_VERBATIM.md](../rulings/PHASE0G_PROPOSAL_RULING_VERBATIM.md) §4. This section records only what changes in the proposal.

The six modules in §B are organizational boundaries, not six abstraction layers. The implementation MUST be the smallest set of files that stays testable. It MUST NOT add a generic capability registry, plugin framework, workflow engine, event bus, dependency-injection framework, or other speculative extension mechanism (ruling §3).

A Core proposal type does not imply a persisted proposal entity. Persistence shape stays deferred to Stage 1 design (ruling §1 and §5).

**C1.** Boundary enforcement MUST be an allowlist of permitted internal package dependencies, not only a deny-list of known packages. The check MUST cover static imports, type-only imports, re-exports, dynamic imports, and indirect paths. It MUST include a negative test, or other reproducible evidence, that a prohibited dependency fails the check. That check MUST run inside the existing required job **Domain lint, test, build** (`.github/workflows/ci.yml`). That job already runs `pnpm --filter @aicaa/domain lint` and `pnpm test:domain` for the pure package. The Web job's `pnpm lint` step is an explicit filter list in the root `package.json` (`@aicaa/web`, `@aicaa/domain`, `@aicaa/db`, `@aicaa/ai`) and the Web job is skipped when Domain fails, so it MUST NOT be the only place the boundary check runs. No new workflow is proposed. The missing ADR-001 import check in `packages/domain/eslint.config.mjs` is a separate existing gap. This phase MUST NOT become a repository-wide import remediation.

**C2.** Type ownership, from files read for this amendment. Anything not in that list is unverified.

| Kind                              | What was read                                                                                                                                                                                                                                                                          | Proposal change                                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Safely reusable shared type       | None found that can be imported without the domain barrel                                                                                                                                                                                                                              | Do not import `@aicaa/domain`                                                                                           |
| Core-specific orchestration types | Not in the repo yet                                                                                                                                                                                                                                                                    | MUST be defined in `@aicaa/rocket-core`                                                                                 |
| Domain-owned business types       | `packages/domain/src/entities/task-suggestion.ts`; `types/actor.ts` (imports capability and assignment types); `types/ids.ts` (branded task, suggestion, and Gmail ids); `src/index.ts` re-exports `UtcInstant` and `TaskSuggestion` from the only public export, `package.json` `"."` | MUST NOT be imported into Core. `UtcInstant` is a string alias, but the public entry also exports the legacy suggestion |
| Transport and persistence         | OpenAPI `ApproveTaskSuggestionRequest` in `packages/contracts/openapi/components/schemas/task-suggestion.yaml`; Prisma `TaskSuggestion` and `AuditEvent`                                                                                                                               | Stay outside Core. Map at the adapter                                                                                   |

Where a domain type cannot be imported without that barrel, Core MUST use a minimal owned representation and the adapter MUST map it. No shared-type package restructure.

**C3.** Pure decision functions MUST NOT read system time, environment variables, external services, or a random id generator. Identifiers MUST be supplied as inputs or created outside the module. `interpretation.ts` MUST only consume and validate a supplied result. It MUST NOT call an AI provider.

**C4.** `approval.ts` evaluates policy on supplied inputs. It does not enforce runtime security. Phase 0G MUST NOT claim database atomicity, durable idempotency, current authorization, persistence integrity, concurrent execution safety, or legacy-route bypass prevention. Typed outcomes MUST separate "eligible for execution" from "verified execution success". Pure approval tests are not proof the workflow is secure.

**C5.** For one proposal version, material fields MUST be treated as immutable. A material change MUST be a revised proposal and a new approval. `readonly` in TypeScript is not runtime or persisted immutability. Phase 0G defines the integrity inputs and the validation behaviour only. Hashing, persistence, and transport stay unresolved.

**C6.** The only capability in this phase is property-linked task capture: recognize that capability, identify missing or ambiguous information, request clarification, consume supplied authorized property context, build a structured proposal, evaluate approval policy, and return a typed outcome. Any other capability MUST return an explicit unsupported outcome. Owner-person resolution, PM intelligence, and maintenance workflows are out of scope.

Ruling §6 items (confirmation URL, server-owned classification and legacy-route bypass, shared-mechanism verification, temporary cleanup, pre-pilot safety limits, and post-baseline numeric thresholds) stay deferred. Phase 0G implementation choices MUST NOT settle them.

Ruling §7: implementation stays blocked until containment, the PR #2 merge, the PR #1 merge, an accepted baseline, an update of this proposal's commit references to that baseline, and Clayton's explicit implementation authorization. References in §A to `7f6bf2f`, `ab09125`, and `c383081` are historical preparation references, not the implementation baseline. The accepted implementation baseline is `61b9a547dc72afe2b8bacb0ab7fefe848da9c820`. PR #5 stays independently reviewable. Unrelated documentation MUST NOT be copied into the implementation pull request.

Ruling §8 adds acceptance evidence on top of §7 below. Pure-policy tests MUST be labelled as such. Tests that need HTTP, a database, or the legacy route are Stage 1 integration tests and MUST NOT be presented as Phase 0G proof. New evidence required, not repeated from §7: independent pure-module execution; deterministic supplied inputs; supported and unsupported capabilities; missing information and ambiguity; structured proposal generation; material proposal-change handling; approval and expiration policy; explicit failure outcomes; automated boundary enforcement and a demonstrated rejected import; no network, database, or delivery dependency; no change to existing business-write paths; existing application regression checks still pass; all four required CI checks pass. A skipped Web check is not a pass.

## 7. Acceptance criteria

- The package builds and its tests pass with no network and no database.
- The cases in §G exist and pass.
- The boundary test fails the build if a forbidden import or `process.env` appears under `src/`.
- `git diff` against the implementation baseline shows no route, migration, Android source, or `packages/db` change.
- No feature flag is defined or enabled.

## 8. Authorization boundary

This document is a proposal. It does not authorize implementation, a merge, a deploy, a feature flag, or a dependency install. Phase 0G implementation remains not authorized. Stage 1 implementation remains not authorized. The next step is architectural review of this proposal.
