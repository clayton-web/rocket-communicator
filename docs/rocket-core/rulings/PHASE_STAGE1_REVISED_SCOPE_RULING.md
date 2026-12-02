ROCKET CORE — ARCHITECTURE DIRECTOR RULING

Subject: Revised Stage 1 Android Coordinator Scope and Approval Endpoint Compatibility Assessment

Reference: Draft PR #3, commit 02a162749528f3ae918297bdde61b0ed1eca157d

Decision: APPROVED WITH CONDITIONS

Authorization: Documentation revisions and Phase 0G proposal preparation only, subject to Clayton's explicit authorization.

1. Executive Decision

The revised Stage 1 scope is accepted as the working scope document, subject to Phase 0G validation and the conditions below.

The reported endpoint compatibility assessment provides sufficient architectural justification to prefer a new versioned confirmation route over extending the existing legacy approval contract.

The following decisions are issued:

- New versioned confirmation endpoint: APPROVED WITH CONDITIONS.
- Revised Stage 1 working scope: ACCEPTED.
- Confirmation URL: Deferred to Stage 1 interface design.
- AI performance and cost thresholds: Deferred until baseline measurement.
- Temporary rawInput retention: Restricted and conditional.
- Temporary conversation lifecycle: Policy established below.
- Phase 0G implementation proposal preparation: APPROVED, subject to Clayton's authorization.
- Phase 0G implementation: NOT AUTHORIZED.
- Stage 1 implementation: NOT AUTHORIZED.

No previously settled architectural decision is reopened.

2. Confirmation Endpoint Decision

Ruling: APPROVE A NEW VERSIONED CONFIRMATION ROUTE.

The reported compatibility assessment establishes a reasonable distinction between the existing legacy approval contract and the stricter requirements for Rocket Core.

The existing approval route permits material changes to a proposal during confirmation. Rocket Core requires confirmation of an immutable, server-owned action proposal.

Attempting to support both behaviours through the same HTTP contract would introduce unnecessary ambiguity and increase the risk of approval-policy bypass.

A new versioned confirmation route is therefore approved as the architectural direction.

However, this approval applies to a new HTTP interface, not a new approval engine.

2.1 Required architecture

The new confirmation route must:

- Authenticate the requesting actor.
- Retrieve the server-owned proposal.
- Validate the strict Rocket Core approval policy.
- Reject material action overrides.
- Validate proposal identity, version, expiration and current permissions.
- Execute through shared domain approval and persistence mechanisms.
- Return a verified execution outcome.

The existing approval route must remain backward compatible for legitimate legacy proposals.

Existing Android and web functionality must not be unnecessarily rewritten.

2.2 Shared execution mechanism

Cursor's recommendation to reuse approveTaskSuggestion and persistApproveTaskSuggestion is accepted as a direction, not as confirmation that these functions are suitable without modification.

Before Stage 1 implementation, Cursor must verify that the shared execution mechanism:

- Cannot substitute unapproved action content.
- Cannot bypass the strict policy through another entry point.
- Supports the required atomicity and concurrency guarantees.
- Supports reliable execution reconciliation.
- Preserves existing domain ownership.
- Produces sufficient audit evidence.

If these requirements cannot be satisfied by the existing functions, a narrowly scoped refactor of the shared domain mechanism may be proposed.

Do not duplicate approval or business-write logic simply to avoid modifying existing code.

2.3 Mandatory protection against legacy-route bypass

This is an important additional condition.

Creating a separate strict confirmation route does not, by itself, prevent a Rocket Core proposal from being submitted to the existing legacy approval route.

The system must distinguish strict Rocket Core proposals from legacy proposals using trusted, server-owned information.

Acceptable approaches include:

- A persisted proposal classification.
- A server-owned capability or policy identifier.
- A structurally distinct proposal representation with enforced execution boundaries.

The final approach must be proposed and reviewed during Stage 1 design.

A client-supplied flag, route preference or clientProfile value is not sufficient.

The legacy approval route must reject attempts to approve a proposal governed by the strict Rocket Core policy.

This protection must remain effective even when the Rocket Core feature flag is disabled.

2.4 Idempotency and transaction requirements

The reported existing transaction is a positive reuse finding.

Writing the task, suggestion update, responsibility row and AuditEvent in one transaction provides a useful foundation.

However, transaction atomicity alone does not establish complete idempotency.

The existing behaviour of returning HTTP 409 on replay may prevent certain repeated approvals, but it does not necessarily allow the client to determine whether the original operation succeeded.

Rocket Core must support reliable reconciliation when:

- The transaction commits but the HTTP response is lost.
- Android retries after a timeout.
- The application closes immediately after confirmation.
- Two confirmation requests arrive concurrently.
- A previously successful confirmation is submitted again.

An already completed action must not create a second task.

An authorized client must be able to recover the original execution outcome or obtain a reliable reference to the existing result.

Cursor must assess whether the existing proposal identifier and transaction model can provide this guarantee before introducing a separate idempotency infrastructure.

Prefer existing durable identifiers and database constraints where sufficient.

3. Acceptance of the Revised Stage 1 Scope

Ruling: ACCEPTED AS THE WORKING STAGE 1 SCOPE.

The reported incorporation map satisfactorily addresses the previous Architecture Director ruling.

The following are confirmed:

- Context-free initial interpretation under ADR-006.
- Context-aware resolution through authorized retrieval.
- API and integration testing without a new web coordinator.
- Existing Communicator database and ADR-020 persistence boundary.
- Deferred owner-person resolution.
- Deferred long-term memory and advanced Android capabilities.
- Baseline-driven AI performance measurement.
- Strict approval semantics.
- Failure recovery and reconciliation.
- Adapter-layer feature controls.
- Explicit timestamp inputs for deterministic policies.
- America/Vancouver as the default timezone.

The document must retain its current status:

Draft — Pending Phase 0G Validation

Acceptance as the working scope does not constitute final implementation approval.

Following Phase 0G, the document must be reconciled against the actual accepted module interfaces, types, policies and boundaries.

Any differences must be explicitly documented.

Do not silently modify the implementation to satisfy assumptions made before Phase 0G was completed.

4. Resolution of the Four Open Items

4.1 Confirmation URL

Ruling: DEFER THE EXACT URL.

The decision to use a new versioned confirmation route is settled.

The precise URL is an interface-design detail that should follow the existing API naming and versioning conventions.

Cursor must propose the URL during Stage 1 interface design and explain its consistency with the existing API.

Do not introduce a new API versioning framework solely for this endpoint.

The confirmation URL is not a blocker for Phase 0G.

Phase 0G must remain independent of HTTP route names and transport contracts.

4.2 Step B performance and cost thresholds

Ruling: DEFER NUMERICAL ACCEPTANCE THRESHOLDS UNTIL BASELINE MEASUREMENT.

The previously approved measure-first approach remains in effect.

However, distinguish between numerical performance targets and operational safety limits.

Numerical performance targets may be established after baseline measurement.

Operational safety limits must be defined before any AI-enabled pilot testing.

These include:

- Maximum model calls per interaction or workflow.
- Maximum retry count.
- Maximum clarification-loop length.
- Request timeout behaviour.
- Input and output size limits.
- Model failure handling.
- Cost containment and emergency disablement.

Cursor must propose these limits before enabling the AI-backed workflow.

The limits may be adjusted after measurement through an authorized configuration change.

Following baseline testing, submit the Step B numerical acceptance thresholds for review before declaring Stage 1 complete.

Do not introduce a separate analytics platform or monitoring service merely to collect these measurements.

Reuse existing instrumentation where practical.

This item is not a blocker for Phase 0G.

4.3 Temporary rawInput retention

Ruling: DO NOT RETAIN RAW INPUT BY DEFAULT BEYOND ITS OPERATIONAL NEED.

Stage 1 does not authorize permanent storage of complete natural-language conversation histories.

Raw input may contain sensitive property, tenant, owner or business information that is unnecessary for executing the resulting task.

Apply the following principles:

- Raw input may be processed transiently during interpretation.
- Temporary retention is permissible only where necessary for an active conversation, clarification or interruption recovery.
- Prefer structured conversation state over repeated storage of full raw messages.
- Do not duplicate raw input across multiple persistence structures.
- Do not automatically include raw input in durable audit records.
- Do not use raw input for long-term learning, preference extraction or model training.
- Do not expose raw input through unrestricted application logs.

Durable audit records should retain the approved action, actor, property reference, proposal version, approval event, execution outcome and other necessary operational evidence.

If the original natural-language instruction must be retained for a specific operational or audit requirement, Cursor must document the purpose, retention period and access controls before implementation.

No new rawInput field is required merely because InterpretationRun currently lacks one.

This item is not a blocker for Phase 0G.

4.4 Temporary conversation row lifetime

Ruling: ADOPT A BOUNDED, CONFIGURABLE TEMPORARY STATE LIFECYCLE.

Temporary conversation state, pending proposals and durable execution records must have distinct lifecycle policies.

The following are provisional Stage 1 pilot defaults, introduced by this ruling:

Temporary conversation state

- Idle expiration: 24 hours after the last meaningful interaction.
- Absolute lifetime: Seven days from conversation creation.
- Expired conversations must not be silently resumed as active workflows.

Pending action proposals

- Default approval validity: 24 hours from proposal creation.
- Expiration must be checked at confirmation time.
- Expired proposals require regeneration and renewed approval.
- Extending a conversation must not automatically extend an existing proposal's validity.

Temporary raw input

- Retain only where justified by operational requirements.
- Delete when no longer necessary for the active workflow.
- Never retain longer than the associated temporary conversation lifecycle unless separately authorized.

Durable approval and execution records

- Must not be deleted merely because the associated conversation expires.
- Retention must follow the applicable existing audit and business-record policies.
- Must retain sufficient evidence to reconcile execution outcomes and prevent unsafe duplicate execution.

These values are initial pilot policy defaults, not permanent architecture constants.

Implementations should use configurable policy values rather than scattered hard-coded durations.

Phase 0G may model expiration using supplied timestamps and policy inputs. It must not implement database cleanup, scheduled jobs or persistence.

Before Stage 1 implementation, Cursor must propose how expired temporary records will be cleaned up using existing infrastructure.

Logical expiration and access enforcement must not depend on a cleanup job running successfully.

Do not introduce a new scheduler, background worker or external service solely for temporary conversation cleanup without demonstrating necessity.

5. Phase 0G Proposal Preparation

Ruling: APPROVED, SUBJECT TO CLAYTON'S EXPLICIT AUTHORIZATION.

Grok may coordinate preparation of the Phase 0G implementation proposal while the remaining Phase 0 operational and documentation work continues.

Proposal preparation may include read-only repository inspection and documentation.

It must not include implementation code, package creation, dependency installation, migrations, route changes or feature activation.

The proposal must be submitted for architectural review before Cursor receives implementation authorization.

5.1 Phase 0G objective

Establish the pure, reusable Rocket Core orchestration foundation within the existing Communicator monorepo.

Phase 0G must provide the architectural foundation required by Stage 1 without implementing the complete Android coordinator workflow.

It must not become an excuse to build speculative capabilities intended for later stages.

5.2 Required proposal contents

The Phase 0G implementation proposal must include:

A. Repository and architecture baseline

- Current branch and commit identifiers.
- Relevant master document sections.
- Applicable ADRs.
- Existing package structure.
- Existing domain types and utilities available for reuse.
- Proposed package placement.
- Known baseline CI failures and dependencies.

B. Package boundaries

- Exact proposed package or directory structure.
- Responsibilities of each approved layer.
- Allowed dependency directions.
- Forbidden imports.
- Automated boundary enforcement.
- Relationship to existing Communicator packages.

C. Pure Core responsibilities

Define the minimum responsibilities necessary to support the approved Stage 1 direction, including:

- Typed interpretation inputs and results.
- Capability identification.
- Structured orchestration decisions.
- Clarification requirements.
- Action proposal representation.
- Deterministic policy evaluation.
- Approval requirements.
- Typed success, rejection and failure outcomes.

Where suitable existing types or mechanisms are available, reuse them rather than introducing parallel abstractions.

D. External responsibilities

Explicitly identify responsibilities outside the pure Core module:

- HTTP transport.
- Android presentation.
- Authentication.
- External context retrieval.
- AI provider access.
- Database persistence.
- Business execution.
- Feature flag access.
- Notification delivery.
- Runtime configuration.
- Operational logging and instrumentation.

The pure module may consume supplied inputs and return structured outputs. It must not perform these external operations directly.

E. Determinism

Document how the module will handle:

- Explicit timestamp inputs.
- Supplied policy configuration.
- Supplied interpretation results.
- Authorized context inputs.
- Repeatable decision-making.
- Expiration evaluation.
- Approval requirements.

Avoid hidden runtime dependencies, implicit system clocks and environment-variable access within the pure module.

F. Strict approval policy foundation

Describe the minimum pure types and validation rules needed to support the future strict confirmation contract.

Do not implement the HTTP confirmation route, proposal persistence or business-write execution during Phase 0G.

Do not prematurely finalize Stage 1 transport or database contracts inside the pure module.

G. Testing strategy

Include proposed tests for:

- Deterministic interpretation-result handling.
- Supported and unsupported capabilities.
- Missing required information.
- Ambiguous property references.
- Clarification decisions.
- Structured proposal generation.
- Approval policy evaluation.
- Proposal expiration.
- Invalid or inconsistent inputs.
- Typed failure outcomes.
- Forbidden imports.
- Independence from external services.

H. Implementation scope

Provide:

- Proposed changed files.
- Proposed new files.
- Any dependency changes.
- Existing code expected to remain untouched.
- Explicit exclusions.
- Risks and unresolved questions.
- Acceptance criteria.
- Rollback or removal approach.

Any new dependency must be individually justified.

6. Phase 0G Scope Restrictions

The following remain prohibited during Phase 0G:

- Android chat screen implementation.
- New HTTP endpoints.
- Changes to existing approval routes.
- Database migrations.
- Temporary conversation persistence.
- External AI provider integration.
- Live PM context retrieval.
- Business record creation or modification.
- Reminder delivery.
- Gmail Review activation.
- Production configuration changes.
- Feature activation.
- Standalone Core microservice.
- Separate database.
- Commercial PWA.
- Long-term memory infrastructure.
- General-purpose workflow engines.
- Speculative multi-agent infrastructure.

Phase 0G must remain proportionate to the immediate Stage 1 requirement.

Do not build a generalized orchestration framework for hypothetical future modules when a smaller, typed foundation satisfies the approved architecture.

7. Documentation and Ruling Integrity

The report describes PHASE_STAGE1_SCOPE_RULING.md as a condensed transcription of the previous Architecture Director ruling.

This requires clarification.

A condensed transcription is acceptable as a clearly labelled summary, but it must not be presented as the complete authoritative ruling.

Architecture rulings must remain traceable and must not lose mandatory conditions through summarization.

Required action:

- Preserve the previous Android Coordinator ruling unchanged.
- Preserve the complete previous Stage 1 scope ruling verbatim in the authoritative ruling record.
- If the condensed version is retained, label it explicitly as a non-authoritative summary.
- Record this new ruling separately.
- Do not silently revise earlier rulings.
- Maintain clear references between the working scope and its governing rulings.

Where a later ruling changes an earlier condition, identify the superseding decision explicitly.

This is a documentation correction, not a request to reopen settled decisions.

8. PR #3 and CI Disposition

PR #3 must remain a draft.

The reported inherited CI failures are acknowledged but are not accepted as a permanent exception.

The existing operational sequence remains unchanged:

1. Complete Communicator containment.
2. Complete independently authorized PM containment.
3. Obtain authorization to merge PR #2.
4. Rebase and validate PR #1.
5. Obtain authorization to merge PR #1.
6. Update PR #3 onto the accepted documentation baseline.
7. Verify its intended documentation-only diff.
8. Verify all four required CI checks.
9. Return the updated PR for review.

The Phase 0G proposal may be prepared concurrently, but Phase 0G implementation must not begin on an unaccepted or ambiguous repository baseline.

Do not repair inherited application CI failures within PR #3.

Do not treat skipped Web checks as passing checks.

9. Instructions to Grok

Subject to Clayton's explicit authorization, coordinate two separate documentation workstreams.

Workstream A: Final working-scope amendments

Instruct Cursor to:

1. Record the new versioned confirmation route decision.
2. Document mandatory legacy-route bypass protection.
3. Document execution reconciliation and idempotency requirements.
4. Incorporate the four open-item rulings.
5. Distinguish pre-pilot operational limits from post-baseline performance targets.
6. Record the provisional temporary-state lifecycle defaults.
7. Correct the authoritative ruling record.
8. Preserve the Draft — Pending Phase 0G Validation status.

Workstream B: Phase 0G implementation proposal

Instruct Cursor to prepare the proposal described in Section 5 through documentation and read-only repository inspection.

Keep the proposal independently reviewable.

Do not combine Phase 0G implementation code with Stage 1 scope documentation.

Neither workstream authorizes operational changes.

10. Required Report Back

Return the following to the Architecture Director:

- Updated PR #3 reference and commit identifier.
- Exact changed file list and diff summary.
- Confirmation that all changes remain documentation-only.
- Updated incorporation map.
- Authoritative ruling record status.
- Any newly identified ADR conflicts.
- Complete Phase 0G implementation proposal.
- Proposed package structure and dependency boundaries.
- Existing code and types identified for reuse.
- Proposed testing and boundary-enforcement strategy.
- Outstanding decisions or blockers.
- Current CI status.
- Confirmation that nothing has been merged, deployed or enabled.

Report any architectural conflict rather than resolving it through an undocumented assumption.

11. Review Limitations and Decisions Introduced

This ruling relies on Grok's submitted report, Cursor's reported repository inspection, the endpoint compatibility findings and the previously established architecture decisions.

The Architecture Director has not independently inspected the full revised scope document, compatibility assessment, repository diff, transaction implementation or referenced CI run.

Consequently, acceptance applies to the reported working scope and architectural direction. It is not independent verification of the repository contents.

The following are explicit decisions or additional conditions introduced by this ruling:

- Preference for a new versioned confirmation route.
- Mandatory server-owned proposal classification or equivalent strict-policy enforcement.
- Protection against legacy-route approval bypass.
- Execution outcome reconciliation following retries.
- Separation of operational safety limits from measured performance targets.
- Restricted raw-input retention.
- Provisional 24-hour conversation idle expiration.
- Provisional seven-day absolute conversation lifetime.
- Provisional 24-hour proposal validity.
- Preservation of complete authoritative ruling records.

The proposed shared approval and persistence functions remain subject to implementation-level validation.

The exact confirmation URL, final persistence representation, cleanup mechanism and numerical performance targets remain unresolved by design. None prevents preparation of the Phase 0G proposal.

12. Final Authorization Boundary

Revised Stage 1 working scope: ACCEPTED.

New versioned confirmation route architecture: APPROVED WITH CONDITIONS.

Documentation amendments: PERMITTED FOLLOWING CLAYTON'S AUTHORIZATION.

Phase 0G implementation proposal preparation: PERMITTED FOLLOWING CLAYTON'S AUTHORIZATION.

Phase 0G implementation: NOT AUTHORIZED.

Stage 1 implementation: NOT AUTHORIZED.

PR merges, deployments, production configuration changes, feature activation and business data modifications: NOT AUTHORIZED.

The next architectural review milestone is the Phase 0G implementation proposal.

Maintain the software-first, AI-minimal approach. Preserve existing domain ownership and reuse existing execution mechanisms wherever safe. The objective remains the shortest architecturally sound path to a functioning Rocket Core coordinator on Clayton's Android phone.
