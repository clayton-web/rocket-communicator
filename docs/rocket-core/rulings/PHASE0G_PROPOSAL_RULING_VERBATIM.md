ROCKET CORE — ARCHITECTURE DIRECTOR RULING

Subject: Phase 0G Implementation Proposal and Stage 1 Scope Amendments

References:

- PR #3: 03d55381b9251037d16f3a0904988ab256fc1fc6
- PR #5: c383081852f2da63c189b54f31aedc52e6d796d3

Decision: APPROVED WITH CONDITIONS

- Stage 1 amended working scope: ACCEPTED.
- Ruling record corrections: ACCEPTED.
- Phase 0G implementation proposal: APPROVED WITH CONDITIONS.
- Implementation authorization: NOT GRANTED.

1. Architecture Assessment

The proposed approach is consistent with the established Rocket Core architecture.

The submission demonstrates appropriate separation between pure orchestration, external interpretation, persistence, transport and business execution.

The decision not to reuse TaskSuggestion as the strict Rocket Core proposal representation is reasonable given its reported limitations.

However, introducing a pure Core proposal type does not automatically justify introducing a separate persisted proposal entity during Stage 1. That remains a later design decision.

The unresolved Stage 1 items do not prevent Phase 0G implementation once its prerequisites and authorization gates are satisfied.

2. Stage 1 Scope and Ruling Record

The amended Stage 1 working scope is accepted. Its status remains Draft — Pending Phase 0G Validation.

The authoritative ruling record, non-authoritative summary labels and explicit supersession note are accepted.

The existing Android Coordinator ruling may remain labelled as lightly condensed. Do not describe it as verbatim.

The reported addition of 1,338 documentation lines is understandable given the requirement to preserve complete historical rulings. However, historical documentation must not become the primary mechanism for determining current implementation requirements.

Apply the following distinction:

- Historical rulings preserve decisions and their rationale.
- The ruling index identifies applicable and superseded decisions.
- The working scope defines current stage requirements.
- ADRs and the master architecture govern system-wide requirements.

Do not repeat complete historical rulings inside future scope documents or implementation proposals.

No additional documentation restructuring is required before Phase 0G.

3. Phase 0G Package Structure

The proposed @aicaa/rocket-core package under packages/* is approved.

The proposed interpretation, orchestration, proposal, approval, policy and outcome modules are acceptable as organizational boundaries.

They are not a requirement to create six independent abstraction layers.

Cursor should use the smallest practical implementation that preserves clear responsibilities and testability.

Do not introduce:

- Generic capability registries without a demonstrated requirement.
- Plugin frameworks.
- Workflow engines.
- Event buses.
- Dependency injection frameworks.
- Speculative extension mechanisms.

Future extensibility should come from clear interfaces and controlled dependencies, not infrastructure built in anticipation of hypothetical requirements.

4. Required Implementation Conditions

C1. Dependency direction and boundary enforcement

The proposed ESLint restrictions and automated source scan are approved.

The checks must enforce the approved dependency direction, not merely prohibit a short list of known packages.

Prefer an explicit allowlist of permitted internal package dependencies.

Boundary enforcement must account for applicable static imports, type imports, re-exports, dynamic imports and indirect dependency paths.

Include a negative test or equivalent reproducible evidence demonstrating that a prohibited dependency causes the check to fail.

Integrate enforcement into an existing required CI check rather than introducing unnecessary CI infrastructure.

The missing ADR-001 import enforcement in packages/domain is a reported existing gap. Record it separately. Do not expand Phase 0G into a repository-wide dependency remediation exercise unless necessary to enforce the new Core boundary.

C2. Type ownership and duplication

Before introducing new types, distinguish:

- Existing shared types that can be safely reused.
- Core-specific orchestration types.
- Existing domain-owned business types.
- Transport and persistence representations.

Do not duplicate established types solely to avoid investigating their ownership.

Equally, do not introduce prohibited dependencies merely to reuse a convenient existing type.

Where an existing type cannot be imported without violating the architecture, use a minimal Core-owned representation and map it at the boundary.

No shared-type package restructuring is authorized by default.

C3. Pure-module determinism

The module must produce equivalent decisions from equivalent inputs.

Supply timestamps, interpretation results, policy configuration and authorized context explicitly.

Do not access system time, environment variables, external services or random identifier generators directly within pure decision logic.

Identifier generation, where required, belongs outside the pure module or must be supplied as an input.

The interpretation module must consume or validate supplied interpretation results. It must not invoke an AI provider.

C4. Approval policy versus execution guarantees

Maintain a clear distinction between pure policy evaluation and runtime enforcement.

Phase 0G may determine whether a supplied proposal and confirmation context satisfy the required approval policy.

It cannot independently guarantee:

- Database atomicity.
- Durable idempotency.
- Current authorization.
- Persistence integrity.
- Concurrent execution safety.
- Prevention of legacy-route bypass.

Those guarantees require the surrounding Stage 1 application and persistence mechanisms.

Do not describe pure approval tests as proof that the complete approval workflow is secure.

Use typed policy outcomes that clearly distinguish eligibility for execution from verified execution success.

C5. Proposal integrity

The pure proposal representation must support the future strict approval contract without prematurely defining its database or HTTP representation.

Material action fields must be treated as immutable for a given proposal version.

Material changes require a revised proposal and renewed approval.

TypeScript readonly declarations alone are not sufficient evidence of runtime or persisted immutability.

The eventual Stage 1 implementation must enforce integrity at the execution boundary.

Phase 0G may define the required integrity inputs and validation behaviour without finalizing the hashing, persistence or transport mechanism.

C6. Minimum viable capability

Phase 0G must remain limited to the foundation required for property-linked task capture.

It must support the pure decision-making necessary for:

- Recognizing the supported capability.
- Identifying missing or ambiguous information.
- Requesting clarification.
- Consuming supplied authorized property context.
- Producing a structured action proposal.
- Evaluating approval policy.
- Returning typed outcomes.

Unsupported capabilities must produce explicit unsupported outcomes.

Do not implement owner-person resolution, general PM intelligence, maintenance workflows or additional business capabilities.

5. Contradiction and Ambiguity Review

The submitted report identifies no new master document or ADR conflicts.

The following potential ambiguities are resolved by this ruling:

Potential ambiguity| Resolution
New Core proposal type versus new database entity| Pure type approved; persistence design deferred.
Interpretation module versus context-free AI call| Pure module consumes interpretation results; AI invocation remains external.
Approval validation versus execution security| Pure policy validation is not proof of runtime security.
Existing import-enforcement gap versus Phase 0G scope| Enforce the new Core boundary; do not automatically expand remediation.
Historical documentation versus current requirements| Preserve history; reference current authoritative decisions.
Modular organization versus generalized framework| Use minimal modules without speculative infrastructure.

These clarifications do not reopen existing ADRs.

No new architectural decision record is required solely to restate these conditions.

6. Unresolved Items

The following remain deferred to their appropriate Stage 1 design or testing gates:

- Exact confirmation URL.
- Server-owned proposal classification and legacy-route bypass protection.
- Shared approval and persistence mechanism verification.
- Temporary conversation cleanup mechanism.
- Pre-pilot operational safety limits.
- Post-baseline AI cost and performance thresholds.

None is a blocker for the pure Phase 0G implementation.

Do not resolve these items prematurely through Phase 0G implementation choices.

7. Repository Readiness and Implementation Gate

Phase 0G implementation remains blocked until the accepted repository baseline is established.

Required sequence:

1. Complete and verify Communicator containment.
2. Complete and verify independently authorized PM containment.
3. Merge PR #2 following authorization.
4. Rebase, validate and merge PR #1 following authorization.
5. Establish the exact accepted implementation baseline.
6. Update the Phase 0G proposal references to that baseline.
7. Obtain Clayton's explicit Phase 0G implementation authorization.

PR #3 and PR #5 must be updated appropriately to reflect their accepted parent branches and retain independently reviewable documentation diffs.

Do not carry unrelated documentation changes into the Phase 0G implementation PR.

The reported inherited CI failures are acknowledged but are not waived. A skipped Web check is not a passing check.

All four required CI checks must pass for Phase 0G acceptance.

8. Implementation Acceptance Criteria

In addition to the existing proposal criteria, Phase 0G acceptance requires evidence of:

- Independent pure-module execution.
- Deterministic results using supplied inputs.
- Supported and unsupported capability handling.
- Missing-information and ambiguity handling.
- Structured proposal generation.
- Material proposal-change handling.
- Approval and expiration policy evaluation.
- Explicit failure outcomes.
- Automated dependency boundary enforcement.
- Demonstrated rejection of prohibited imports.
- No external network, database or delivery dependencies.
- No changes to existing business execution pathways.
- Successful existing application regression checks.
- All four required CI checks passing.

Cursor must distinguish tests of pure policy from tests that will only become possible during Stage 1 integration.

9. Instructions to Grok

Incorporate the conditions in this ruling into the Phase 0G implementation proposal.

A concise amendment is sufficient. Do not rewrite the entire proposal or repeat this ruling throughout the documentation.

Proceed with the remaining repository readiness activities under their existing authorization gates.

Once the accepted baseline is established, request Clayton's authorization to implement Phase 0G as one bounded work package.

Routine engineering decisions within the approved scope do not require further individual architectural review.

Escalate only material architectural deviations, security concerns, dependency changes outside the approved boundaries, scope expansion or unresolved requirements affecting correctness.

No further broad planning cycle is required.

10. Required Implementation Report

Following authorized implementation, return:

- Exact baseline, branch and commit identifiers.
- PR reference.
- Changed files and dependency changes.
- Final package structure.
- Implemented responsibilities.
- Boundary enforcement evidence.
- Test results and CI status.
- Deviations from the approved proposal.
- Unresolved Stage 1 dependencies.
- Confirmation that prohibited functionality was not introduced.
- Updated estimate for the remaining Stage 1 work.

Keep the report concise and evidence-based. Reference established requirements instead of reproducing them.

11. Review Limitations

This review is based on the submitted artifact identifiers, reported document contents and Cursor's reported repository inspection.

The Architecture Director has not independently inspected the complete PR diffs, the 173-line implementation proposal, referenced ADRs or CI logs.

The reported absence of architectural conflicts is therefore provisionally accepted rather than independently verified.

The additional conditions introduced by this ruling concern dependency enforcement, type ownership, deterministic inputs, proposal integrity and the distinction between pure approval policy and runtime execution guarantees.

12. Final Disposition

Stage 1 working scope: ACCEPTED.

Ruling record corrections: ACCEPTED.

Phase 0G implementation proposal: APPROVED WITH CONDITIONS.

Further architectural planning cycle: NOT REQUIRED unless a material conflict emerges.

Phase 0G implementation: Awaiting accepted repository baseline and Clayton's explicit authorization.

Stage 1 implementation, merges, deployments, feature activation and live-data modifications: Not authorized by this ruling.

The architectural foundation is sufficiently defined to proceed toward implementation. The priority is now completing the operational prerequisites and producing tested software within the approved boundaries.
