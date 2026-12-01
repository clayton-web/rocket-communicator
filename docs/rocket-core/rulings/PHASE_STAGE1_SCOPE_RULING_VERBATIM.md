ROCKET CORE — ARCHITECTURE DIRECTOR RULING

Subject: Stage 1 Android Coordinator Scope Document
Reference: Draft PR #3, commit 9eed74734b842e6edf2115803751bf845bbba159
Decision: APPROVED WITH CONDITIONS
Document status: Draft — Pending Phase 0G Validation
Authorization: Documentation revisions and architectural planning only.

1. Overall Assessment

The reported Stage 1 scope is consistent with the approved Rocket Core architecture and the previous Android Coordinator ruling.

The reported investigation of the existing capture and approval pathways is particularly useful. Cursor has correctly distinguished functionality that exists from functionality that is suitable for reuse.

The approval endpoint findings are material. The existing endpoint cannot be considered sufficient for Rocket Core merely because it already supports Owner authentication, pending status and version checking.

The draft may remain the working Stage 1 scope, subject to the rulings and amendments below.

This is conditional approval of the scope direction, not final acceptance of the document or authorization to implement Stage 1.

2. Answers to Questions 1–7

Question 1: ADR-006 — Context-free first model call

Ruling: YES. Preserve ADR-006.

Context-aware task capture does not require the first model call to contain property or portfolio context.

The intended sequence is:

1. Receive the user's natural-language instruction.
2. Use deterministic interpretation where sufficient.
3. Where AI interpretation is necessary, perform the initial model call without retrieved business context.
4. Extract the intended capability, property references, task description, date references and other relevant information.
5. Retrieve authorized property context through the appropriate adapter.
6. Resolve the references using deterministic software wherever possible.
7. Request clarification when resolution is ambiguous.
8. Use a subsequent context-aware AI call only when necessary.
9. Construct a structured action proposal.
10. Obtain approval before execution.

For multi-turn clarification, existing temporary conversation state may be used by the surrounding orchestration layer. A simple clarification response should not automatically trigger another model call.

Context awareness is a property of the overall workflow, not a requirement that every model invocation receive business context.

The scope must explicitly distinguish:

- Initial interpretation.
- Authorized context retrieval.
- Deterministic resolution.
- Optional context-assisted reasoning.
- Action proposal construction.

Do not reopen ADR-006.

Question 2: API tests as ADR-012's minimal internal client

Ruling: YES, with a distinction.

Authenticated API tests and a minimal development test harness are acceptable as the internal interface for architectural and integration validation.

They do not require the creation of a web coordinator.

However, automated API tests alone do not satisfy the final Android Stage 1 acceptance criteria.

Distinguish between:

- Phase 0G validation: pure module tests.
- Stage 1 backend validation: authenticated API and integration tests.
- Stage 1 user acceptance: the existing Android application running on Clayton's phone.

No separate web shell is authorized.

Do not modify ADR-012 merely to accommodate this testing approach. If its actual wording creates a conflict, report that conflict before proceeding.

Question 3: Temporary conversation rows and ADR-020

Ruling: YES. Use the existing Communicator database within the approved ADR-020 schema boundary.

No second database is authorized.

Temporary conversation persistence, pending proposals and associated coordination state belong within the approved Rocket Core persistence boundary, provided this is consistent with ADR-020.

The following ownership distinction must be maintained:

- Rocket Core owns coordination state.
- Existing domain services own business records.
- Rocket PM remains authoritative for its property records.
- Task services remain authoritative for created tasks.

Prefer existing suitable persistence structures before introducing new tables.

Any additional temporary conversation rows must have:

- Authenticated user and organization ownership.
- Appropriate property-level access enforcement.
- Defined lifecycle and expiration rules.
- Controlled retention and cleanup.
- Recovery behaviour for interrupted conversations.
- Separation between temporary conversational content and durable audit records.

Do not store entire conversation histories indefinitely merely because database storage is available.

No database migrations or persistence implementation are authorized in Phase 0G.

Any proposed schema changes belong in the later Stage 1 implementation proposal.

Question 4: Long-term memory, voice, screen and share exclusions

Ruling: CONFIRMED. These are Stage 1 exclusions, not permanent product exclusions.

The following remain part of the broader Rocket Core product direction, subject to future scoped approval:

- Long-term memory.
- Preference learning.
- Voice interaction.
- Android screen awareness.
- Screenshot interpretation.
- Screen capture.
- Share-sheet integration.
- Additional conversational interfaces.

The Stage 1 scope document must explicitly state that these capabilities are deferred rather than rejected.

Master document section 23 remains unchanged.

Previously approved hybrid memory architecture remains unchanged.

The personal native Android application may eventually support richer capabilities than the commercial PWA. Feature parity is not required.

Do not implement speculative infrastructure for these future capabilities during Stage 1.

Question 5: Owner-person resolution

Ruling: DEFER OWNER-PERSON RESOLUTION IN STAGE 1.

Stage 1 must not depend on reliable owner-person identity resolution if the required authoritative relationships are not currently available.

The first capability is property-linked task capture, not contact identity management.

For example, the instruction:

"Follow up with the owner of 1587 Hammond on Friday."

May produce a task associated with the resolved property, containing the instruction to follow up with the owner.

It must not invent, infer or claim to have resolved a specific owner-person record.

Requirements:

- Property resolution remains mandatory for this capability.
- Owner-person resolution is not required for Stage 1 acceptance.
- An unresolved owner reference may be retained as descriptive task content.
- The interface must not present an unresolved person as a verified contact.
- No owner contact record may be created or modified.
- No owner communication may be initiated.
- If a request genuinely requires a specific person's identity to execute safely, request clarification or report that the capability is unavailable.

If an existing authoritative owner relationship is discovered, report it for architectural review. Do not expand Stage 1 automatically.

This narrows the optional owner-resolution element of the previous ruling. It does not reopen the broader owner-person architecture.

Question 6: Measure first for AI cost and latency

Ruling: APPROVED.

Do not invent numerical performance targets without an established baseline.

However, "measure first" must not become an indefinite exemption from performance and cost controls.

Use a two-step approach.

Step A — Baseline measurement

Record:

- AI calls per completed task.
- AI calls per clarification turn.
- Input and output token usage.
- Estimated model cost per completed task.
- Model response latency.
- End-to-end proposal latency.
- Approval-to-execution latency.
- Interpretation failures.
- Clarification frequency.
- Successful completion rate.
- Percentage of requests resolved without AI.

Measurements must distinguish successful requests, clarification requests and failed requests.

Step B — Acceptance thresholds

Following baseline measurement, submit proposed numerical targets and operating limits for architectural review.

These must be approved before Stage 1 is declared complete.

Regardless of the baseline, the following structural requirements apply immediately:

- No AI call for a standard approval button press.
- No AI call for deterministic permission validation.
- No AI call for execution verification where software can verify the result.
- No unnecessary repeated interpretation of unchanged inputs.
- Bounded model retries and clarification loops.
- Defined timeout and failure behaviour.
- No uncontrolled model invocation chains.

Instrumentation must avoid unnecessarily recording sensitive tenant, owner or property information.

Question 7: Existing approval endpoint versus new endpoint

Ruling: Preserve the existing confirmation pathway where possible, but introduce a distinct strict approval contract for Rocket Core.

The reported gaps are material:

- Approval is not bound to the resolved property.
- Approval is not bound to immutable action content.
- Approval expiry is not enforced.
- Approval requests can replace summary points and the due instant.
- InterpretationRun does not store rawInput.

Rocket Core must not reuse the existing approval endpoint as-is.

However, these findings do not automatically justify creating a second approval service or duplicating the execution pathway.

The preferred architecture is:

1. A structured, server-owned action proposal.
2. An immutable approved action payload.
3. A strict confirmation contract.
4. A shared deterministic approval and execution mechanism.
5. Existing domain services performing the actual business write.

For Rocket Core proposals, the confirmation request must not be able to replace the approved task description, property, due date or other material action fields.

Any material edit must produce a revised proposal requiring renewed approval.

The strict approval contract must bind confirmation to:

- Authenticated actor.
- Organization.
- Proposal identifier.
- Proposal version.
- Capability and action type.
- Resolved property identifier.
- Material action payload.
- Expiration time.
- Required permissions.

The proposal must have an immutable server-owned representation, with a canonical content hash or an equivalent verifiable integrity mechanism.

The system must also enforce:

- Pending proposal status.
- Current authorization.
- Expiration.
- Idempotency.
- Concurrency protection.
- Prevention of duplicate business writes.
- Revalidation of material changes.
- Auditable execution outcomes.

Endpoint selection ruling:

Prefer extending the existing confirmation endpoint if a strict Rocket Core confirmation contract can be introduced without weakening security or breaking existing clients.

The server must determine which approval policy applies from the stored proposal type or equivalent trusted metadata. It must not rely on a client-supplied flag to select a weaker policy.

If safe compatibility cannot be maintained, a new versioned confirmation endpoint is acceptable, provided it delegates to the same underlying approval and execution mechanism.

Do not create a parallel approval engine.

Cursor must prepare a compatibility assessment covering:

- Existing Android and web callers.
- Current approval request and response contracts.
- Existing proposal editing behaviour.
- Backward compatibility requirements.
- Strict Rocket Core confirmation behaviour.
- Idempotency and transaction handling.
- Existing audit structures.
- Required tests.
- Whether the current endpoint can safely support both contracts.

Submit the assessment before choosing the final HTTP endpoint design.

Regarding rawInput:

The absence of rawInput in InterpretationRun is not automatically an architectural defect.

Approval integrity requires preservation of the exact proposed action, not necessarily indefinite preservation of the user's original natural-language instruction.

If temporary raw input retention is required for conversation recovery, debugging or auditability, define its purpose, access controls and retention period.

Do not introduce permanent raw conversation storage by default.

Phase 0G boundary:

Phase 0G may define and test pure approval policy, immutable proposal structures, validation rules and typed outcomes.

Phase 0G must not modify the existing HTTP approval route, add persistence, perform business writes or implement the complete Stage 1 approval workflow.

Those changes require a separately approved Stage 1 scope.

3. Phase 0G Assumptions

The reported assumptions in section 12 are accepted, subject to validation against the approved master architecture and ADRs.

Confirmed:

- Pure in-process Rocket Core module.
- Existing Communicator monorepo.
- No network access within the pure module.
- No database access within the pure module.
- No business writes or delivery side effects.
- Automated package boundary and forbidden-import enforcement.
- Typed, deterministic approval policies.
- Supplied or mocked interpretation results.
- Context retrieval, AI provider access, persistence and execution outside the pure module.
- No standalone Core microservice.
- No second database.
- Context-free initial model interpretation under ADR-006.
- Temporary conversation persistence deferred beyond Phase 0G.
- Feature controls defaulting to disabled.
- IANA America/Vancouver as the default timezone.
- Existing routes remaining operational when Rocket Core is disabled.

Additional clarification:

Feature flags belong in the surrounding application or adapter layers. The pure Core module may receive policy inputs but must not directly access environment variables, remote configuration services or feature flag providers.

Similarly, time-dependent policies should receive an explicit clock or timestamp input so expiry and date-related decisions remain deterministic and testable.

4. Additional Required Scope Amendments

A. Property resolution

Define deterministic resolution rules, including exact matches, partial matches, multiple matches and no matches.

Do not use AI-generated property identifiers as authoritative identifiers.

All selected properties must be validated against authorized records.

B. Reminder terminology

Distinguish between:

- A task with a follow-up date.
- A stored reminder record, if supported by the existing domain.
- Automated reminder delivery.

Stage 1 must not imply that Clayton will receive a notification when reminder delivery remains disabled.

The Android interface must communicate this distinction clearly.

C. Failure recovery

Include acceptance scenarios for:

- A business write succeeding while the HTTP response is lost.
- Repeated confirmation following a timeout.
- Application restart during a pending proposal.
- Permission changes after proposal creation.
- Property context becoming unavailable before approval.
- Feature disablement while a proposal is pending.
- AI provider failure.
- Expired proposals.
- Material edits requiring renewed approval.

Where an execution outcome is uncertain, the system must reconcile the existing operation before attempting another business write.

D. Feature isolation

The strict Rocket Core approval policy must remain enforceable even when the feature is disabled.

Disabling Rocket Core must prevent new unauthorized execution without allowing existing Core proposals to fall back to a weaker legacy approval pathway.

Existing non-Core functionality must continue to operate normally.

E. Data ownership and privacy

Document the minimum property context required for Stage 1.

Do not retrieve or send complete property, owner or tenant records to an AI provider when a limited subset is sufficient.

Context retrieval must occur after authorization and must respect organization, role and property boundaries.

5. PR #3 and CI Disposition

The reported docs-only status is accepted provisionally.

PR #3 must remain a draft.

The reported Domain and Android failures are understood to be inherited from the PR #1 baseline. They are not accepted as a permanent CI exception.

The required sequence remains:

1. Complete the approved containment operations.
2. Obtain authorization to merge PR #2.
3. Rebase and validate PR #1.
4. Obtain authorization to merge PR #1.
5. Update PR #3 onto the appropriate accepted documentation baseline.
6. Verify that the resulting PR contains only the intended Stage 1 documentation changes.
7. Verify all four required CI checks pass.
8. Return the updated draft for review.

Do not modify application code in PR #3 to resolve inherited CI failures.

Preserve the existing ruling document byte-for-byte. Record this new ruling separately rather than silently rewriting the previous decision.

Do not merge PR #3 until the applicable architectural and owner authorization gates have been satisfied.

6. Instructions to Grok and Cursor

Subject to Clayton's explicit authorization, instruct Cursor to perform a documentation-only revision of PR #3.

Required work:

1. Incorporate the seven rulings above into the Stage 1 scope.
2. Record this ruling as a separate architecture ruling document.
3. Update the Phase 0G assumptions and dependencies.
4. Remove owner-person resolution as a Stage 1 acceptance requirement.
5. Define the two-step AI measurement and performance acceptance process.
6. Document the strict approval contract and endpoint compatibility decision criteria.
7. Add the failure recovery, privacy and feature isolation requirements.
8. Clearly distinguish deferred capabilities from permanently rejected capabilities.
9. Identify any conflicts with existing master document sections or ADRs.
10. Prepare the approval endpoint compatibility assessment through read-only repository inspection.

Do not introduce implementation code, database migrations, dependencies, feature activation or production configuration changes.

The Phase 0G implementation proposal may be prepared separately for architectural review. Its preparation does not authorize implementation.

7. Required Report Back

Grok must return:

- Updated draft PR reference.
- Exact branch and commit identifiers.
- Changed file list and diff summary.
- Summary of how each ruling was incorporated.
- Approval endpoint compatibility assessment.
- Relevant existing ADR references and supporting repository evidence.
- Any remaining contradictions or unresolved architectural decisions.
- Updated CI status and explanation of inherited failures.
- Confirmation that the work remains documentation-only.
- Confirmation that nothing has been merged, deployed or enabled.

Any recommendation to introduce a new confirmation endpoint must explain why extending the existing endpoint is unsuitable and demonstrate that approval and execution logic will not be duplicated.

8. Review Limitations

This ruling is based on the submitted artifact identifiers, reported scope contents, Cursor's reported repository findings and previously established architectural decisions.

The Architecture Director has not independently inspected the full 302-line scope document, repository contents, ADR-006, ADR-012, ADR-020 or the referenced CI run during this review.

Accordingly, approval applies to the reported scope direction and the conditions specified here. It is not independent verification of the complete PR.

The final HTTP confirmation endpoint design remains unresolved pending the compatibility assessment.

Owner-person deferral, strict confirmation semantics, temporary data lifecycle requirements and the baseline-driven performance acceptance process are explicit decisions or additional conditions introduced by this ruling.

Any conflict with an existing approved ADR must be returned for review rather than resolved through an undocumented implementation decision.

9. Final Authorization Boundary

Stage 1 scope direction: APPROVED WITH CONDITIONS.

Documentation revisions: Permitted following Clayton's explicit authorization.

Phase 0G proposal preparation: Permitted following Clayton's explicit authorization.

Phase 0G implementation: NOT AUTHORIZED.

Stage 1 implementation: NOT AUTHORIZED.

PR merges, deployments, production configuration changes, feature activation and business data modifications: NOT AUTHORIZED.

The immediate objective remains a narrow, reliable, property-aware conversational task coordinator within the existing Android application.

Preserve the approved architecture, reuse existing software where safe, and avoid creating additional services or infrastructure without demonstrated necessity.
