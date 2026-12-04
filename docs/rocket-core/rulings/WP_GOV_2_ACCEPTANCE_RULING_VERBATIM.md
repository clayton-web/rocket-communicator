ROCKET CORE — DIRECTOR ACCEPTANCE OF WP-GOV-2 EXECUTION PLAN
(Verbatim as pasted by the owner into the Auditor chat, message t1u, 2026-12-04 01:55 PT.)

1. Decision

Accept the proposed WP-GOV-2 read-only execution plan.

Proceed with source inventory, consolidation, independent specialist audits, adversarial review and operational scenario testing.

No additional preliminary planning approval is required.

2. Resolve identified document conflicts

Existing MASTER_ARCHITECTURE.md

Preserve docs/rocket-core/MASTER_ARCHITECTURE.md unchanged, including its byte-for-byte director-document integrity.

Use ARCHITECTURE_GUIDE.md as the provisional filename for the new consolidated architecture master.

The consolidated guide must reference the original authoritative architecture document and identify subsequent binding decisions.

Do not overwrite or silently supersede the original.

Existing DECISIONS.md

Preserve docs/DECISIONS.md and its machine-guarded D001–D165 baseline unchanged.

Create DECISION_REGISTER.md as an active decision index and reconciliation layer.

Reference existing decision identifiers rather than duplicating or modifying frozen records.

Do not change the existing validation harness to accommodate documentation consolidation.

Other authoritative records

Preserve ADRs, verbatim rulings, historical evidence, executable contracts, machine-validated documentation and necessary code-adjacent technical documents.

The six-master-document model does not require eliminating independently necessary authoritative records.

3. Transcript-only requirements

Extract the exact original director rulings for applicable post-baseline requirements, including M8–M11, A1–A6, R5–R8 and subsequent Stage 1 decisions.

Record source conversation, message reference, original wording, applicability and supersession status.

Do not reconstruct missing verbatim text from summaries.

If exact source text cannot be retrieved, identify the specific missing requirement and request it through one consolidated director clarification package.

Do not initiate separate clarification cycles for each requirement.

4. Authority hierarchy

Propose an explicit documentation authority hierarchy.

Distinguish:

- Owner-approved strategic decisions.
- Binding director rulings.
- Effective governance and authorization requirements.
- Technical source-of-truth records.
- Consolidated operational guidance.
- Current project-state observations.
- Historical and superseded records.

A consolidated document must not silently override a binding requirement.

Any proposed substantive supersession requires explicit director acceptance and applicable owner approval.

5. Requirements classification

Classify active requirements into:

A. Permanent architectural constraints.

B. Standing governance and security controls.

C. Temporary containment measures.

D. Work-package-specific execution restrictions.

E. Historical evidence and superseded requirements.

F. Deferred capabilities and future decisions.

For temporary and work-package-specific restrictions, identify their applicability, expiration or closure conditions.

Do not carry closed work-package restrictions into general development governance without justification.

In particular, assess whether repeated manual preflights, exact implementation-attempt limits and individual corrective-action authorizations remain appropriate for isolated development under the proposed risk-based model.

Preserve strict controls over production, shared environments, credentials, permissions and consequential actions.

6. Token and documentation measurements

Accept cl100k_base as the consistent comparative measurement method.

Report:

- Total repository documentation tokens.
- Current active operational documentation tokens.
- Proposed six-master-document tokens.
- Typical per-task context requirements.
- Fresh coordinator handover context requirements.
- Percentage reduction in comparable active context.

Do not claim a reduction by comparing the entire historical archive against only the new active documents.

Preserve the archive and report active-context improvements separately.

Do not treat tokenizer measurements as exact Grok billing or context-window measurements.

7. Independent audits

Proceed with the four specialist audit contexts and the fifth adversarial review context.

Retain independent initial findings before cross-review.

Record reviewer inputs, source access, findings, severity and dispositions.

Resolve critical and high-severity findings before acceptance.

Target two formal audit rounds.

If material findings remain after the second round, report them rather than claiming acceptance or continuing indefinitely.

8. Operational scenario testing

Include at least 12 scenarios covering:

- Routine feature-branch implementation.
- Recoverable local test failure.
- Corrective commit within authorized scope.
- File digest mismatch.
- Non-material evidence discrepancy.
- CI rerun within approved limits.
- Unauthorized ruleset modification.
- Unexpected production alias movement.
- Ambiguous external execution outcome.
- Android test APK distribution.
- Live business-data or external communication authorization.
- Fresh coordinator conversation handover.

Add scenarios where necessary to test identified high-risk weaknesses.

Scenario tests must be hypothetical or isolated and must not trigger real external actions.

The fresh coordinator test must use only the proposed active documentation and explicitly referenced necessary source records.

It must correctly identify current state, permitted actions, escalation requirements and the next development step.

9. Documentation maintenance model

Define for each master document:

- Responsible role.
- Authoritative inputs.
- Update triggers.
- Verification requirements.
- Conflict-resolution procedure.
- Versioning and freshness expectations.

Prefer event-driven updates over repetitive scheduled rewriting.

Prevent PROJECT_STATE.md from becoming an ever-growing historical activity log.

Preserve historical evidence separately.

10. Specialized agents

The approved strategic position is that the four specialized Rocket agents have not yet been established as completed operational agents.

Underlying software, prototypes or planning conversations may exist.

Verify their actual status where source access permits.

Distinguish existing software capabilities from functioning autonomous agents.

Do not expand this assessment into implementation or architectural redesign of those agents.

The approved priority remains:

1. Rocket Core and Rocket Communicator functional MVP.
2. Secure general-purpose remote computer interaction.
3. Rocket Documents.
4. Rocket Touchbase.
5. Rocket Ad Generator.
6. Rocket Research.

11. Baseline and coordination

Continue drafting against main a499b13.

WP-GEN-1 merge preparation remains a separate workstream.

Before final acceptance and repository implementation authorization, reconcile the documentation proposal against the latest verified main baseline.

Incorporate WP-GEN-1 closure evidence when available.

Do not require the WP-GEN-1 merge to complete before beginning read-only WP-GOV-2 work.

WP-S1-0 remains held pending consolidation scope reconciliation.

WP-S1-1 remains held.

12. Authorization

Read-only assessment, off-repository drafting and independent audits are approved.

No repository modifications, commits, pushes, PRs, settings changes, credential changes, deployments or database mutations are authorized.

Existing governance remains binding until its replacement is explicitly accepted and authorized.

Proceed through the proposed audit program without requesting routine intermediate director approvals.

Return one consolidated acceptance package, one consolidated clarification request if essential, or a genuine blocker.

The objective is a smaller, clearer and more effective operating model, not a larger documentation system describing how to create smaller documentation systems.
