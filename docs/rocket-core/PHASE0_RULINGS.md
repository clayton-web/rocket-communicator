ROCKET CORE ARCHITECTURE

Phase 0 Architectural Rulings and Conditional Approval
(Issued by Clayton's architecture director (ChatGPT), relayed by Clayton 2026-11-28. Governing.)

Overall outcome

APPROVED WITH MODIFICATIONS — PHASE 0 BASIS ONLY

The revised architecture is substantially aligned with the Rocket Core Master Architecture and Implementation Plan.

The original three-stage implementation sequence remains approved in principle:

1. Context-aware, property-linked task capture.
2. Read-only PM dashboard intelligence.
3. Approved maintenance request creation.

This ruling does not authorize broad implementation, production deployment, production database changes or merging PR #1.

Individual implementation and release authorizations remain separate.

The reported repository findings and CI results are accepted as evidence supplied by Rocket Core Architecture and Cursor, subject to the outstanding verification requirements below.

---

1. DECISION RULINGS

D1 — ADR-001: Module-first Rocket Core architecture

RULING: APPROVE

Approve the initial implementation of Rocket Core as a logically independent module within the communicator repository:

"packages/rocket-core"

This is consistent with the master document's preference for a modular monolith and avoidance of premature infrastructure complexity.

The following conditions apply:

- Rocket Core must not depend directly on communicator UI components.
- Rocket Core must not depend directly on Android-specific or PWA-specific functionality.
- Application access must occur through explicit capability contracts and adapters.
- Communicator-specific persistence and transport implementations must remain outside the Core domain layer.
- Core must not import application-specific database implementations directly.
- Dependencies must follow a documented direction.
- Import boundaries must be enforced through automated checks.
- The module must remain reasonably extractable into an independent backend service later.
- Initial implementation must contain no production routes, database migrations or AI model calls.

The initial module is a domain and contract foundation, not an operational Rocket Core backend.

Master document alignment: Sections 4, 5, 8, 22 and 25.

Conflict: None, provided logical independence is enforced rather than merely documented.

---

D2 — ADR-015: Communicator main branch protection

RULING: MODIFY

Approve required checks and mandatory review for communicator main.

However, production deployment protection must be established before any CI repair or documentation merge that could trigger deployment.

Branch protection alone does not solve the existing deployment risk.

The reported production SHA is: "b86d437"
The reported main SHA is: "7f6bf2f"

Therefore, merging a documentation-only PR may deploy previously accumulated application changes.

Required actions:

1. Verify the actual production deployment SHA.
2. Verify the current main SHA.
3. Review the complete production-to-main difference.
4. Identify application changes that have not yet reached production.
5. Establish a production deployment safeguard.
6. Prevent unauthorized direct pushes to main.
7. Repair CI in an isolated branch.
8. Verify all required checks.
9. Enable mandatory passing checks and review requirements.
10. Obtain explicit authorization before deploying any accumulated changes.

Production deployment safeguards may involve a supported deployment approval mechanism, a separate production release branch, or another verified Vercel/GitHub configuration.

The exact mechanism must be proposed and reviewed.

Do not assume that a documentation-only merge is a documentation-only production release.

Required checks:

- contracts
- domain
- web
- android

Verify that the required check names correspond to actual, consistently reported CI statuses.

Any administrative bypass must be restricted and documented.

Master document alignment: Sections 32, 35, 41 and 45.

Conflict: The proposed timing is insufficient if CI repair must merge into an unprotected, automatically deploying main branch.

---

D3 — ADR-006: Context-free initial AI interpretation

RULING: MODIFY

Approve a context-free first AI interpretation pass for the initial task capture workflow.

This is appropriate for:

- Intent classification.
- Extraction of explicit task information.
- Identification of possible entity references.
- Extraction of requested dates.
- Identification of missing information.

However, this must be an MVP processing strategy rather than a permanent restriction on Rocket Core intelligence.

The intended processing sequence is:

1. Attempt deterministic interpretation where practical.
2. Invoke AI for initial unstructured interpretation when necessary.
3. Validate the structured interpretation.
4. Retrieve relevant confirmed context through authorized software operations.
5. Resolve entities deterministically wherever possible.
6. Use targeted contextual AI reasoning only when necessary.
7. Request clarification when ambiguity remains.
8. Prepare the appropriate action.

The initial interpretation pass must not receive unrestricted access to application records or persistent memory.

Subsequent reasoning may receive the minimum relevant authorized context necessary to complete the task.

Confirmed case state is authoritative for workflow execution, but the system must support corrections, updated context and legitimate changes in user intent.

A user should not need to restate information that Rocket Core has already reliably established.

Master document alignment: Sections 6, 7, 10, 11 and 12.

Potential conflict: A permanently context-free AI architecture would conflict with the personalized intelligence and multi-turn context objectives.

Approved interpretation: Context-free first pass for the initial workflow, with controlled contextual reasoning available when justified.

---

D4 — ADR-014: Property confirmation before writes

RULING: MODIFY

Approve mandatory property verification before every property-related write.

Do not establish a permanent requirement for explicit user confirmation of the property before every write.

These are different requirements.

Every property-related write must have:

- A resolved authoritative property identifier.
- Verified user access.
- Verified organization scope.
- Appropriate action permissions.
- A validated relationship between the action and the property.

For Stage 1 and Stage 3, explicit confirmation of the property is acceptable as an initial safety measure.

However, the confirmation should normally be incorporated into the action approval rather than requiring a separate interaction.

Example:

"Create a maintenance request for the dishwasher leak at 1587 Hammond?"

Approving this action confirms both the property and the proposed maintenance request.

Explicit property clarification is mandatory when:

- Multiple plausible matches exist.
- The property reference is ambiguous.
- The property differs from the established conversation context.
- The authoritative identifier cannot be verified.
- The user's access is uncertain.
- The proposed action conflicts with existing confirmed context.

For future authorized autonomous workflows, a previously confirmed and reliably resolved property may be used without repeated manual confirmation, subject to policy.

Master document alignment: Sections 10, 16, 17 and 28.

Potential conflict: Permanent manual confirmation for every write would undermine Level 3 and Level 4 autonomy and unnecessarily increase user interaction.

Approved interpretation: Mandatory software verification for every property-related write, with explicit confirmation required during the initial implementation and whenever ambiguity or policy warrants it.

---

D5 — Timezone architecture and CI repair

RULING: MODIFY — APPROVE OPTION A WITH ADDITIONAL REQUIREMENTS

Use IANA "America/Vancouver" for Vancouver-based local scheduling.

Do not hard-code PST, PDT, UTC-7 or UTC-8 as the permanent timezone implementation.

However, "America/Vancouver" must not become the only supported timezone throughout the entire Rocket Core platform.

It should be the configured default for the current organization or user.

Future organizations and users must be able to use their appropriate IANA timezone identifiers.

Scheduling architecture

Distinguish between:

- Absolute timestamps.
- Local calendar dates.
- Local wall-clock times.
- Recurring local-time schedules.
- Timezone identifiers.

Store absolute execution timestamps in UTC where appropriate.

Preserve the relevant IANA timezone and local scheduling intent for recurring reminders and other wall-clock-based schedules.

For example, a recurring reminder at 9:00 AM Vancouver time should remain a 9:00 AM local reminder rather than permanently binding itself to a fixed UTC offset.

Interpret relative instructions such as "tomorrow" using the applicable user or workflow timezone, not the server's default timezone.

Test requirements

Repair obsolete timezone expectations, but do not make the entire test suite self-referential.

Tests that derive expected results from the same timezone library used by the implementation can pass even when the installed timezone data is incorrect or outdated.

Use two complementary test categories:

1. Behavioural tests verifying scheduling semantics independently of specific offsets.
2. Explicit timezone conformance fixtures verifying selected known transition dates and expected offsets against authoritative timezone rules.

Verify the reported British Columbia timezone changes against authoritative provincial information and the relevant IANA timezone database release.

The reported ICU 78.3 / tz 2026e behaviour should be treated as supplied technical evidence until independently reproduced.

Runtime verification

Verify timezone behaviour across:

- Local development Node runtime.
- CI Node runtime.
- Vercel production Node/ICU runtime.
- PostgreSQL.
- Android runtime.
- Any scheduling or date-processing libraries.

Record runtime and timezone-data versions where available.

Where a platform does not expose a reliable timezone-data version, use behavioural conformance probes.

A timezone version guard should detect incompatible or outdated runtime behaviour rather than unnecessarily requiring every platform to expose identical version strings.

Reminder code audit

Inspect actual scheduling logic for:

- Hard-coded PST or PDT assumptions.
- Fixed UTC offsets.
- Server-local timezone dependencies.
- Incorrect interpretation of relative dates.
- Incorrect recurrence calculations.
- Date-only versus timestamp confusion.
- Existing scheduled reminders affected by timezone rule changes.

If application logic requires modification, submit a separate scoped implementation proposal.

Do not silently expand a CI repair into a production scheduling behaviour change.

Master document alignment: Sections 6, 19, 21, 32 and 35.

Conflict: A globally hard-coded Vancouver timezone would conflict with commercial scalability. Deriving every expected test result from installed timezone data would weaken independent verification.

Approved interpretation: Configurable IANA timezone scheduling, with Vancouver as the initial default, UTC where appropriate, independent conformance tests and runtime verification.

---

D6 — ADR-017: Production PM identification

RULING: APPROVE

Approve the proposed verification approach.

The reported evidence suggests that the public "rocket-pm-dashboard" repository is associated with the production Vercel project: "rocket-pm-dashboard-app"

However, matching routes, health payloads and base paths are supporting evidence, not definitive proof of the deployed repository and commit.

Before any live PM read operation:

- Confirm the Vercel project.
- Confirm the Git repository binding.
- Confirm the production branch.
- Confirm the deployed commit SHA.
- Confirm the production domain and route.
- Confirm the relevant environment configuration.
- Confirm the authentication requirements.
- Confirm that the proposed access is read-only.
- Confirm the authoritative PM database or data service.

Do not assume the private May 2026 repository is obsolete until its role has been verified.

If it is stale or abandoned, document its status rather than deleting or modifying it.

Because the candidate production repository is public, verify that no sensitive business data, production credentials or private configuration are exposed through repository contents or deployment artefacts.

Master document alignment: Sections 9, 25, 31, 42 and 47.

Conflict: None.

---

D7 — Core-to-communicator service authentication

RULING: APPROVE WITH CONDITIONS

Approve a scoped, single-organization, accept-only service credential for the initial Core-to-communicator task acceptance operation.

This credential must be implemented before Stage 1 write execution.

Requirements:

- Server-side storage only.
- No exposure to browser or Android client code.
- Explicit organization binding.
- Explicit capability or endpoint scope.
- No unrestricted communicator API access.
- Credential rotation and revocation.
- Appropriate expiration or lifecycle management.
- Secure transport.
- Rate limiting where appropriate.
- Auditable usage.
- Independent request validation.
- Fail-closed behaviour.

The service credential authenticates Rocket Core as a service. It must not independently establish that a particular user is authorized to create a task.

The request must preserve a trustworthy initiating-user identity and relevant authorization context.

The communicator must validate organization scope and the applicable authorization requirements rather than trusting arbitrary user identifiers supplied by the caller.

The credential must not become a mechanism for bypassing user permissions.

For the initial deployment, single-organization scope is appropriate.

The architecture must support additional organization-scoped credentials or an equivalent multi-tenant authentication mechanism later.

If Core and communicator initially operate in the same trusted server process, evaluate whether a direct internal application service call is simpler than an unnecessary HTTP round trip.

The authentication contract should remain valid when the integration eventually crosses a service boundary.

Master document alignment: Sections 8, 17, 30 and 31.

Conflict: None, provided service authentication is not substituted for user authorization.

---

D8 — Stage 1 follow-up capture without delivery

RULING: APPROVE

Approve Stage 1 recording of follow-up intentions without enabling notification delivery.

For an instruction such as: "Remind me tomorrow to follow up with the owner."

Stage 1 may:

- Interpret the follow-up request.
- Resolve the applicable property.
- Determine the intended local date.
- Store the follow-up record.
- Associate the follow-up with the task or relevant entity.
- Display the recorded follow-up.

Stage 1 must not:

- Send notifications.
- Enable disabled notification flags.
- Trigger external communications.
- Claim that a notification has been scheduled for delivery when delivery is unavailable.

The user-facing confirmation must accurately describe what happened.

Example: "Follow-up recorded for tomorrow. Automatic reminder notifications are not enabled."

The data model should distinguish a recorded follow-up from a scheduled and deliverable reminder.

Revisit delivery after D5 timezone verification and the required notification reliability review.

Master document alignment: Sections 19, 20, 21 and 26.

Conflict: None. This is a legitimate reduction in initial MVP scope.

---

D9 — PR #1 merge authorization

RULING: APPROVE WITH ADDITIONAL CONDITIONS

PR #1 may merge only after:

1. All required documentation revisions are completed.
2. Architectural rulings are accurately recorded.
3. CI is green.
4. Main is protected.
5. The actual production SHA is confirmed.
6. The actual main SHA is confirmed.
7. The production-to-main difference is reviewed.
8. The deployment safeguard is verified.
9. The PR is reviewed against the latest applicable main baseline.
10. Clayton explicitly authorizes the merge.

If merging PR #1 would deploy accumulated application changes, separate authorization for those production changes is required.

Authorization to merge documentation must not automatically constitute authorization to release unrelated application changes.

If automatic deployment is temporarily disabled or otherwise safely gated, the documentation merge may proceed without production release after explicit approval.

Perform appropriate post-merge verification.

If a production release is separately authorized, perform a production smoke check and verify the resulting deployed SHA.

Master document alignment: Sections 32, 41, 42 and 45.

Conflict: None, with the additional deployment distinction.

---

2. BATCH ADR RULING

ADR-002/003/004/005/007/008/009/010/011/012/013/016

RULING: APPROVE IN PRINCIPLE, SUBJECT TO TEXT VERIFICATION

The batch is approved in principle based on the reported architecture review and summarized agreements.

This is not unconditional approval of ADR text that has not been independently reviewed.

Rocket Core Architecture must confirm that each ADR:

- Aligns with the master architecture.
- Incorporates the applicable rulings in this document.
- Does not introduce conflicting data ownership.
- Does not introduce unauthorized implementation scope.
- Does not create permanent restrictions from temporary MVP decisions.
- Does not weaken security or approval requirements.
- Does not introduce unnecessary infrastructure complexity.
- Clearly distinguishes foundational contracts from deferred functionality.

Provide a concise ADR decision matrix containing:

- ADR identifier.
- Title.
- Selected option.
- Decision rationale.
- Relevant master document sections.
- Dependencies.
- Implementation timing.
- Any conditions or exceptions.

If an ADR contains an unreported consequential decision, return it for separate review.

Do not mark all twelve ADRs unconditionally approved solely on the basis of this batch ruling.

---

3. CORE DATABASE LOCATION

RULING: MODIFY — APPROVE DIRECTION, DEFER IMPLEMENTATION

A separate Core schema within the existing communicator PostgreSQL database is a reasonable initial deployment strategy.

However, the logical ownership and isolation contract should be established during Phase 0 rather than deferred entirely to Stage 1.

Phase 0 should document:

- Proposed Core schema ownership.
- Migration ownership.
- Database role boundaries.
- Organization isolation requirements.
- Application access restrictions.
- Backup and recovery implications.
- Cross-schema access policy.
- Authoritative data ownership.
- Future extraction considerations.

The initial Core schema may eventually contain:

- Conversation state.
- Entity references.
- Workflow state.
- Approval records.
- Capability execution records.
- Audit records.
- Memory records.
- Development coordination records where appropriate.

Do not implement these tables merely because they appear in the target architecture.

Implement only the minimum persistence required by the approved Stage 1 scope.

A PostgreSQL schema is a logical namespace, not automatically a security boundary. Appropriate database privileges and application-level authorization remain necessary.

Do not permit unrestricted cross-schema queries that bypass application capability contracts.

Master document alignment: Sections 5, 9, 12, 18, 30 and 34.

Implementation: Deferred until separately approved Stage 1 persistence work.

---

4. REQUIRED DOCUMENTATION REVISIONS

Approve the identified documentation gaps, with the following requirements.

4.1 Timezone ADR

Incorporate the complete D5 ruling.

Distinguish timezone configuration, absolute timestamps, local scheduling intent, recurrence, runtime compatibility and test conformance.

4.2 Service authentication ADR

Incorporate D7.

Explicitly distinguish service identity, initiating-user identity, organization scope and action authorization.

4.3 Production PM evidence

Document verified production bindings and outstanding evidence.

Do not describe repository identity as conclusively established until the Vercel Git binding and deployment SHA have been confirmed.

4.4 PM owner-person record

Resolve the apparent conflict with the master document's source-of-truth ownership matrix.

Determine whether:

- An authoritative owner-person record exists elsewhere.
- Ownership information is represented through a different PM data model.
- The capability is missing entirely.

If the record does not exist, document it as a capability gap.

Do not create a duplicate owner database within Rocket Core to compensate.

Do not expand Stage 1 into owner management merely to satisfy a target-state ownership matrix.

The ownership matrix describes the intended authority for information when that information exists. It does not establish that every anticipated record type already exists.

4.5 Core persistence location

Document the proposed separate-schema direction and isolation requirements.

Defer migrations and physical table creation.

4.6 CI repair

Document CI repair as an explicit Phase 0 workstream.

Separate:

- Timezone test correction.
- Potential scheduling implementation defects.
- Android CI tooling repair.
- Production deployment protection.

The Android setup correction must use supported tooling and explicitly identify required SDK packages.

Do not remove Android testing or weaken CI requirements simply to achieve a green result.

4.7 AI cost and observability contract

Establish a minimal telemetry contract during Phase 0.

The contract should support future recording of:

- Correlation identifier.
- Workflow identifier.
- Capability identifier.
- Organization and authorized user scope.
- Model provider.
- Model identifier.
- AI invocation purpose.
- Input and output token counts where available.
- Estimated inference cost.
- Cost currency and pricing version.
- Execution duration.
- Cache usage.
- Execution result.
- Error classification.
- Retry count.
- Deterministic versus AI-assisted processing.

Sensitive prompts, tenant records and full conversation content must not be logged by default.

Do not build a complete analytics dashboard or cost management platform during Phase 0.

The initial objective is a stable measurement contract that can be implemented incrementally.

This telemetry contract should also support future Rocket Dev software opportunity analysis.

---

5. ROCKET DEV ARCHITECTURAL ADDENDUM

The previously proposed Rocket Dev addendum must be acknowledged in the revised architecture.

Rocket Dev is intended to allow conversational identification, evaluation and coordinated development of new software capabilities through Rocket Core.

Phase 0 should establish only:

- Rocket Dev's logical responsibility boundary.
- Its relationship with Rocket Core Architecture.
- Its relationship with Cursor and other coding agents.
- A reserved development capability namespace.
- Development permission boundaries.
- Relevant operational telemetry requirements.
- Future development gateway integration boundaries.

The existing Rocket Core Architecture Grok Bot remains the current architectural coordinator.

No implementation of automated coding-agent initiation, development gateways, autonomous code modification or automated production deployment is authorized during Phase 0.

The actual integration capabilities of Cursor and Grok remain subject to technical verification.

Rocket Dev must not delay the original three-stage MVP.

---

6. REVISED PHASE 0 IMPLEMENTATION ORDER

RULING: MODIFY THE PROPOSED ORDER

The original sequence is broadly correct, but production verification and deployment protection must occur earlier.

Phase 0A — Documentation revision

1. Complete the identified documentation gaps.
2. Incorporate the rulings in this document.
3. Add the minimal Rocket Dev architectural boundary.
4. Update the ADR decision matrix.
5. Identify all remaining unresolved decisions.
6. Confirm that PR #1 remains documentation-only.

No application implementation or deployment.

Phase 0B — Production baseline verification

1. Record communicator production SHA.
2. Record communicator main SHA.
3. Record PR #1 base and head SHAs.
4. Verify communicator Vercel Git bindings.
5. Verify PM Vercel Git bindings.
6. Confirm PM production SHA.
7. Review the complete communicator production-to-main difference.
8. Identify any unreleased application changes.
9. Document current deployment triggers.

Use read-only verification wherever possible.

No test pushes to production.

Phase 0C — Deployment containment

Before merging any CI repair or documentation changes:

1. Establish an approved production deployment safeguard.
2. Prevent unauthorized direct pushes to main.
3. Establish review requirements where practical.
4. Verify the deployment containment configuration.
5. Document the eventual production release process.

Required passing checks may be finalized after CI repair.

Any configuration change requires appropriate authorization.

Phase 0D — Isolated CI repair

Prepare a separately scoped CI repair branch or PR.

Required work:

- Correct obsolete timezone test expectations.
- Add appropriate timezone conformance coverage.
- Audit scheduling code for fixed-offset assumptions.
- Repair Android SDK setup.
- Restore web job execution.
- Verify contracts, domain, web and Android jobs.

If the timezone audit identifies an actual scheduling defect, report it separately and request implementation approval.

Do not silently modify production scheduling behaviour.

Verify the combined CI repair and documentation changes against the intended integration baseline.

All four jobs must pass.

No production deployment.

Phase 0E — Finalize main branch protection

After verifying the required checks:

- Require passing checks.
- Require review.
- Restrict direct pushes.
- Restrict unauthorized bypass.
- Verify the protection configuration.
- Document the process for approved emergency changes.

If GitHub repository settings or account capabilities prevent the intended protection configuration, report the blocker and propose an alternative.

Phase 0F — Controlled integration of CI and documentation

Establish the precise merge order for the CI repair and documentation PR.

Normally:

1. Merge the approved CI repair under verified deployment containment.
2. Update PR #1 against the repaired main baseline.
3. Re-run all required checks.
4. Complete final documentation review.
5. Obtain Clayton's explicit merge authorization.
6. Merge PR #1.
7. Verify the resulting main SHA and repository state.

Do not release accumulated application changes without separate authorization.

Perform staging or preview smoke checks where applicable.

If production is intentionally unchanged, verify that it remains unchanged.

Phase 0G — Pure Rocket Core module

After separate implementation authorization, create: "packages/rocket-core"

Initial scope:

- Core domain types.
- Capability contracts.
- Code-defined capability registry.
- Entity reference contracts.
- Deterministic property resolution interfaces.
- Organization scope contracts.
- Approval binding contracts.
- Execution result types.
- Minimal observability contracts.
- Import-boundary enforcement.
- Unit tests.

No:

- Production routes.
- Database migrations.
- Live PM reads.
- Production writes.
- Model calls.
- Notification delivery.
- Cursor agent automation.
- Production deployment.

Required tests include:

- Two-organization isolation at the domain and contract level.
- Ambiguous property resolution cannot produce an executable write.
- Approval parameter hash mismatch invalidates approval.
- Unknown capabilities fail closed.
- Unauthorized capabilities fail closed.
- Invalid capability arguments are rejected.
- Changed consequential parameters require renewed approval.
- Core does not import communicator-specific UI or infrastructure implementations.
- Deterministic resolution does not invoke AI.

Approval hashing must use a defined canonical representation of the relevant action parameters.

An approval should bind to the relevant organization, initiating user, capability and consequential parameters.

The pure module tests do not establish that production database isolation or end-to-end authorization has been verified. Those require later integration tests.

Phase 0H — PM stub rename

Prepare a separately scoped PM naming change.

Before implementation:

- Identify all references to the existing Rocket Core stub.
- Determine whether it affects public APIs.
- Determine whether it affects database structures.
- Determine whether it affects existing integrations.
- Identify backward compatibility requirements.
- Establish an appropriate replacement name.

Do not combine a naming correction with an unrelated PM database redesign.

The rename may be developed in parallel with the pure Core module if repository boundaries and dependencies permit.

The rename must be separately reviewed and authorized before production deployment.

Phase 0I — Exit gate

Complete a formal Phase 0 review before authorizing Stage 1.

---

7. PHASE 0 EXIT CRITERIA

Phase 0 is complete only when:

1. The revised architecture is approved.
2. Applicable ADRs have recorded rulings.
3. Outstanding consequential decisions are identified.
4. Production repository bindings are verified.
5. Production and main SHAs are recorded.
6. Unreleased application changes are understood.
7. Production deployment safeguards are verified.
8. Main branch protection is operational.
9. All four required CI checks pass.
10. Timezone behaviour and runtime limitations are documented.
11. Reminder delivery remains disabled.
12. Core module boundaries are enforced.
13. Initial capability contracts are established.
14. Initial authorization contracts are established.
15. Initial entity reference contracts are established.
16. Core persistence ownership and proposed location are documented.
17. AI cost and observability contracts are documented.
18. The owner-person capability gap is documented.
19. PM naming conflicts are resolved or have an approved, non-blocking remediation plan.
20. Required pure-module tests pass.
21. No unauthorized production deployment has occurred.
22. No unauthorized production data modification has occurred.
23. Rocket Dev's future architectural boundary is documented.
24. Stage 1 scope, dependencies and acceptance criteria are prepared.
25. Clayton explicitly authorizes progression to Stage 1.

Phase 0 completion must not be represented as proof that Rocket Core is operational.

The initial operational demonstration remains Stage 1.

---

8. MASTER ARCHITECTURE CONFLICT SUMMARY

Conflict 1: Permanent context-free reasoning. A context-free first pass is acceptable. A permanent prohibition on contextual reasoning is not.

Conflict 2: Permanent manual property confirmation. Initial explicit confirmation is acceptable. Mandatory repeated user confirmation for every future property-related write would conflict with authorized autonomy.

Conflict 3: Global Vancouver timezone. Vancouver is an appropriate initial configured timezone. A globally fixed Vancouver timezone would conflict with commercial scalability.

Conflict 4: Self-referential timezone tests. Timezone-derived test expectations alone are insufficient to establish runtime correctness. Independent conformance coverage is required.

Conflict 5: CI repair before deployment containment. Repairing or merging CI changes without addressing automatic production deployment creates an unacceptable release risk.

Conflict 6: Deferring persistence ownership entirely. Physical Core table creation may be deferred. Logical ownership and isolation contracts should be established during Phase 0.

Conflict 7: Service identity versus user authority. A service credential must not bypass user-level authorization.

Conflict 8: Missing owner-person capability. A missing authoritative record must be documented as a capability gap. It must not result in unnecessary duplication of PM data within Core.

Conflict 9: Missing Rocket Dev boundary. The architecture should acknowledge future conversational software development and controlled optimization. Implementation is deferred.

No fundamental conflict has been identified with the module-first architecture, code-defined registry, deterministic property matching, initial Level 2 autonomy cap or separation of scheduling from notification delivery.

---

9. AUTHORIZATION BOUNDARIES

This ruling authorizes Rocket Core Architecture to coordinate the documentation revision and prepare the necessary implementation proposals.

It does not independently authorize:

- Merging PR #1.
- Merging the CI repair PR.
- Changing production deployment settings.
- Deploying accumulated main changes.
- Implementing the Core module.
- Creating database tables.
- Performing live PM reads.
- Creating production tasks.
- Creating maintenance requests.
- Enabling reminder delivery.
- Renaming production PM components.
- Initiating automated coding-agent development through Rocket Core.

Prepare scoped proposals and obtain the required authorization at the appropriate gates.

Do not repeatedly reopen approved architectural principles unless new evidence identifies a material conflict.

---

10. FINAL DECISION MATRIX

| Decision | Ruling |
|---|---|
| D1: Module-first Core | APPROVE |
| D2: Main protection | MODIFY |
| D3: Context-free first pass | MODIFY |
| D4: Property confirmation | MODIFY |
| D5: IANA timezone strategy | MODIFY — Option A with additional safeguards |
| D6: Production PM verification | APPROVE |
| D7: Scoped service credential | APPROVE WITH CONDITIONS |
| D8: Follow-up capture without delivery | APPROVE |
| D9: Controlled PR #1 merge | APPROVE WITH ADDITIONAL CONDITIONS |
| Batch ADRs | APPROVE IN PRINCIPLE, SUBJECT TO TEXT VERIFICATION |
| Core database location | MODIFY — approve direction, defer implementation |
| Proposed Phase 0 order | MODIFY |
| Rocket Dev | Establish architectural boundary only |

Final outcome

APPROVED WITH MODIFICATIONS — PHASE 0 BASIS ONLY.

The next authorized architectural activity is the documentation revision pass.

The most urgent operational risk is the relationship between communicator main, red CI, missing branch protection and automatic production deployment.

Address that risk before merging changes.

Maintain the original objective of a lean architectural foundation followed by three practical implementation stages.

Do not turn Phase 0 into development of the entire Rocket Core platform.

Rocket Core understands, remembers, decides and coordinates.
Rocket applications execute.
Rocket Dev identifies and coordinates software improvements.
Rocket Core Architecture protects architectural integrity.
The user retains ultimate authority.
