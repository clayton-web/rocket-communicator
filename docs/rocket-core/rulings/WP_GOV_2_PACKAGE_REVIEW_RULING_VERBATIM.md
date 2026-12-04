ROCKET CORE — DIRECTOR REVIEW OF WP-GOV-2 ACCEPTANCE PACKAGE
(Verbatim as pasted by the owner into the Auditor chat, message t5u, 2026-12-04, received before 03:44 PT. Copied from the owner's message text; nothing reconstructed.)

1. Overall disposition

Accept the completed assessment and audit work.

Final acceptance of the consolidated operating model remains pending.

Do not initiate a third full audit round.

The remaining work is a focused decision-resolution and simplification pass, followed by targeted verification of affected requirements.

Preserve the completed audit evidence.

2. Efficiency objective

The reported increase in typical per-task context is not an acceptable final outcome.

Historical preservation is required, but historical records must not become mandatory reading for every routine task.

Establish three documentation loading levels:

A. Minimal operational context: current project state, applicable authorization rules, active work-package scope and relevant architecture constraints.

B. Task-specific references: retrieve only the relevant decisions, ADRs, contracts and implementation guidance.

C. Historical and audit archive: retrieve on demand for conflicts, incidents, architectural changes or evidence verification.

The six masters are authoritative navigation and operating documents, not a mandatory full-context bundle for every task.

Separate unresolved proposals and historical rationale from effective operational instructions.

After incorporating accepted rulings, remeasure realistic per-task context and fresh handover context using comparable methods.

Target a material reduction in routine context consumption. Do not manipulate classification or measurement boundaries to manufacture savings.

3. Architecture and authority

Accept the browser-first strategic direction.

For Q-24, later explicitly approved decisions supersede earlier decisions only within their stated scope.

Preserve the original MASTER and historical rulings.

For Q-40, the owner retains final product, financial and risk-acceptance authority. The Architecture Director provides architectural and technical rulings.

An unresolved disagreement stops the affected work until explicitly resolved.

Neither role may treat an unresolved conflict as permission to bypass security, legal, platform or data-integrity requirements.

For Q-23, Q-29 and Q-37, do not silently override communicator law.

Where existing communicator decisions or ADRs require formal amendment, identify the minimum necessary amendments and incorporate them into the relevant implementation package.

Do not create unnecessary architectural dependencies solely because an earlier decision was written for a narrower product scope.

For Q-22, accept D-C as the architectural approval in principle for a structurally distinct Core proposal mechanism.

Record the necessary communicator decision or ADR reconciliation before implementing it. Preserve legacy proposal-path protections.

4. Core task and execution architecture

Accept the distinction between operational Core requests and existing Communicator business tasks.

Core owns request, workflow, execution, approval and telemetry records.

Existing Communicator Task records remain authoritative for their existing business purpose.

A browser workflow must not create a Communicator Task merely because Rocket Core needs an operational history record.

Prefer distinct names such as CoreRequest and CoreExecution to avoid ambiguity with the existing Task entity.

Accept OTD-07 in principle, subject to the required ADR-002 and ADR-020 reconciliation.

Avoid speculative general-purpose frameworks beyond what the first functional slice requires.

5. Runtime authorization

For Q-33 and Q-39, distinguish development governance from product runtime authorization.

Accept an authenticated owner approval through Rocket Communicator as the intended runtime authorization mechanism for a consequential business action.

The approval must bind:

- Authorized actor and organization.
- Workflow and execution identity.
- Exact proposed action and material payload.
- Target system and relevant business entity.
- Applicable permission and risk classification.
- Expiry and replay protection.
- Current authorization at execution time.

A material change invalidates the approval.

Where a property is the subject of an action, preserve applicable property identity and authorization binding under ADR-014.

For Q-35, apply the existing property-subject protection to external property-related actions where relevant. Do not require an artificial property identifier for unrelated workflows.

Accept pre-submit verification in principle. A browser agent's assertion alone is not sufficient evidence of correct execution.

Generalize the existing approval policy where practical. Do not create an independent browser approval bypass.

Development-specific FRESH-15, coordinator GO and merge authorization procedures do not become mandatory steps for every ordinary runtime business action.

Production infrastructure changes, credential changes, governance changes and other administrative operations remain separately controlled.

No consequential browser action is authorized by this ruling.

6. Browser execution

Accept OTD-01 and OTD-02 as a focused provider assessment and bounded technical spike proposal.

Prefer:

- One browser execution engine.
- One reusable execution interface.
- Provider-held browser sessions where suitable.
- Minimal additional infrastructure.
- A separate runner only if technically justified.

Accept OTD-08: browser-only initial scope.

Do not introduce a full remote desktop environment unless a demonstrated workflow requires it.

For Q-32 and OTD-03, do not route activity through the owner's computer to circumvent a website's automation restrictions.

Accept OTD-05 in principle: a secure, time-limited owner reauthentication channel, subject to provider verification.

Do not transfer raw browser cookies or credentials through chat.

Provider selection must consider measurable usage, recording controls, credential isolation, permitted automation, execution reliability and cost.

7. First functional workflow

Do not make rental-comparable research, MLS access, Touchbase discovery or Dropbox Sign integration mandatory dependencies of the first technical milestone.

Separate:

A. First Android-to-Core-to-browser technical demonstration using synthetic or controlled pages.

B. First useful real-world read-only workflow using a permitted source.

C. First authenticated workflow.

D. First consequential action with verified approval and execution.

These may be separate milestones.

For OTD-06, select the first useful workflow after the permitted-source assessment.

Do not require the first workflow to be a complete specialized agent.

Do not claim browser feasibility where the historical evidence demonstrates only executor fetching.

For OTD-09, exclude prohibited sources and respect website access restrictions.

For Q-36, preserve synthetic-data isolation initially. Propose a narrowly scoped public-read-only test boundary separately if needed.

Do not require production alias activation merely to demonstrate a properly isolated owner-accessible test application.

8. Telemetry, task history and reporting

Preserve the owner's mandatory product requirements.

The first functional browser release must include:

- Structured request history.
- Execution records and status.
- Available token usage.
- Measured or estimated execution costs.
- Basic on-demand reports.
- Result verification references.

Accept metadata-only operational telemetry in principle.

For Q-34, OTD-10 and PSS-11, prefer privacy-appropriate derived task descriptions rather than indefinite raw instruction retention.

Do not use raw client information, credentials, browser recordings or sensitive traces as optimization data.

For OTD-11 and OTD-12, propose 13-month metadata retention with appropriate content scrubbing as an owner decision, not an approved retention change.

Identify the required ADR-021, D113, D155 and retention-policy amendments.

For OTD-13, minimize screenshot retention. Where screenshots are necessary for approval or diagnosis, propose short-lived restricted storage and deletion.

For OTD-14, owner-supplied time-saving baselines may be used if clearly labelled as estimates.

Use deterministic database queries for reporting wherever practical.

9. Bounded runtime recovery and AI execution

Accept BX-14 in principle:

- Bounded retries for idempotent read-only steps.
- Respect Retry-After.
- No retry to circumvent access restrictions.
- No blind retry of consequential actions.
- Reconcile uncertain outcomes before any permitted further action.
- Record retry consumption separately.

For PSS-9 and OTD-15, the previous one-call interpretation limit is not an appropriate universal limit for browser agents.

Retain that limit for the original Stage 1 interpretation workflow unless separately amended.

Propose separate browser execution budgets covering:

- Maximum steps.
- Maximum tokens.
- Maximum cost.
- Maximum elapsed time.
- Maximum retries.
- Global spending limits.

These limits require explicit acceptance before live AI-browser execution.

10. Governance simplification

Accept the risk-based governance direction in principle.

Routine isolated development must not require separate owner approval for every recoverable test failure, corrective edit or minor evidence discrepancy.

Within an explicitly authorized work package, permit bounded local correction and testing.

Feature-branch corrective commits, pushes and CI reruns may be included in a work-package authorization with declared limits and expected side effects.

Preserve the distinction between isolated work and Preview deployments that may have access to production credentials.

For PS-1 through PS-5, prepare a final compact authorization matrix reflecting these principles and the exact retained exceptions.

Retain stricter controls for:

- Main merges.
- Shared database changes.
- CI workflow and security-sensitive dependency changes.
- Production-capable environments.
- Credentials and permissions.
- Deployment settings.
- Production alias movement.
- Live business actions.
- Emergency recovery.

For Q-6, owner authorization alone does not silently lift production containment. Require an explicit applicable activation or containment-lift decision.

For Q-9, do not represent coordinator-authored summaries as verified verbatim director rulings. Preserve their conservative effect until reconciled.

For Q-10, accept DEV-D4 as closed based on the reported explicit empty-bypass verification and subsequent WP-GEN-1 closure.

For Q-7, Q-17 and Q-27, preserve accepted residual risks and their applicable scope. Require a specific production activation assessment before changing the pinned public deployment.

11. Sequencing supersessions

Accept the browser-first sequencing objective underlying PSS-1–17.

Do not treat this as blanket acceptance of every proposed architectural, retention or safety-control change.

Produce a compact disposition table separating:

- Sequencing changes accepted.
- Existing controls retained.
- Formal ADR or communicator decision amendments required.
- Owner-specific decisions required.
- Deferred matters not on the first-milestone critical path.

Accept PSS-1, PSS-3, PSS-7 and PSS-8 in strategic principle.

Accept PSS-2 as a future bounded spike proposal, not execution authorization.

Accept PSS-4 for ordinary operational database instrumentation, without relaxing production monitoring restrictions.

Accept PSS-6 only to the extent that the additional service is demonstrated necessary.

Accept PSS-13 as correction of stale Android installation guidance.

PSS-5, PSS-9, PSS-11 and PSS-12 require the specific telemetry, safety and retention reconciliation described above.

PSS-10 and PSS-14–17 require the exact scope, route, schema and architectural changes to be stated before implementation.

For Q-14, prefer WP-S1-0 option B in principle, subject to its final exact file scope and reconciliation.

Do not discard the existing property-linked task architecture.

12. Remaining owner decisions

Consolidate only decisions that genuinely require owner input.

Include:

- Exact Touchbase workflow scope.
- Telemetry and metadata retention.
- Browser provider budget.
- AI execution spending limits.
- Paid API subscriptions.
- Advertising publication boundaries.
- Other consequential business permissions.

Do not make decisions needed only for later specialized workflows prerequisites of the first technical demonstration.

For Q-38, the consolidated strategic amendment supersedes the two preceding browser-first and telemetry amendment prompts. It does not supersede unrelated architectural or governance decisions.

For Q-41, recommend that the owner permit bounded read-only P0 feasibility assessment before final implementation acceptance. This is not permission to provision or execute live workflows.

13. Documentation and handover

Accept the six-master-document structure in principle.

Preserve historical documents, machine-guarded decisions, ADRs and original rulings.

Use the existing project documentation hierarchy unless a specific relocation is justified.

Use qualified decision identifiers where ambiguity exists.

PROJECT_STATE must be a concise current-state record, not an accumulating activity log.

Update it at material state transitions.

Missing verbatim records must be labelled accurately. Do not reconstruct purported verbatim text.

For Q-12, identify the exact missing Android ruling and whether its absence materially blocks the first milestone.

14. Development estimates

Recalculate the development schedule using the proposed streamlined governance model.

Separate:

1. Android-to-Core connectivity.
2. Synthetic browser technical demonstration.
3. First useful permitted read-only workflow.
4. Foundational telemetry and reporting.
5. First authenticated workflow.
6. First consequential workflow.
7. Four priority workflow categories.
8. Secure live pilot.
9. Property management integration.

Identify the shortest safe critical path.

Do not assume every existing Stage 1 package or production activation gate is required for an isolated technical demonstration.

Report engineering effort, elapsed time, owner involvement and unresolved feasibility assumptions separately.

The previous 6–10 week pilot estimate is not accepted as a delivery commitment.

15. Final deliverable

Return one focused resolution package containing:

- Effective director decisions.
- Exact remaining owner decisions.
- Remaining formal architectural amendments.
- Revised minimal-context operating model.
- Revised authorization matrix.
- Revised critical path and estimates.
- Updated token measurements.
- Targeted verification of affected high findings and ambiguous or failed scenarios.
- Exact proposed documentation implementation scope.
- First functional work-package proposal.

Do not initiate another full audit round.

Do not reopen settled decisions without material new evidence.

16. Authorization boundary

WP-GOV-2 remains read-only.

No repository modifications, commits, pushes, PRs, infrastructure provisioning, credentials, live browser execution, deployments or database changes are authorized.

The existing governance remains binding until the replacement is formally accepted and authorized.

WP-GEN-1 remains CLOSED.

WP-S1-0 and WP-S1-1 remain held.

The objective of this final resolution pass is to finish the documentation transition and begin functional development, not initiate another open-ended architecture exercise.
