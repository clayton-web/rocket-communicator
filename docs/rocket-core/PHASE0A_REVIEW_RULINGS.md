(Issued by Clayton's architecture director (ChatGPT), relayed by Clayton 2026-11-28 10:20 PT. Governing.)

ROCKET CORE ARCHITECTURE

Phase 0A Completion Review and Phase 0B/0C Rulings

Overall outcome

PHASE 0A ACCEPTED — CONDITIONAL AUTHORIZATION TO PROCEED WITH BASELINE VERIFICATION AND CONTAINMENT PLANNING

The documentation revision is accepted as satisfying the Phase 0A activity, based on the supplied completion report.

The revised architecture remains aligned with the Rocket Core Master Architecture, Phase 0 rulings and Rocket Dev addendum.

The reported PR state is acknowledged:

- Repository: "clayton-web/rocket-communicator"
- PR: #1
- Head: "b72622e"
- Base: "7f6bf2f"
- Scope: Documentation only under "docs/rocket-core/"
- Merge status: Not merged
- Production deployment: None reported
- Deployment settings changes: None reported

This acceptance does not authorize merging PR #1, modifying production settings, implementing application code or deploying software.

---

1. DECISION RULINGS

Decision 1 — Accept Phase 0A documentation revision

RULING: APPROVE

Accept Phase 0A as satisfying the documentation-revision activity.

The reported revisions address the previously identified requirements:

- ADR rulings recorded.
- Master architecture rulings preserved verbatim.
- Timezone architecture documented.
- Service authentication boundaries documented.
- Core persistence direction documented.
- AI telemetry contract documented.
- Production PM evidence documented.
- Owner-person capability gap documented.
- CI repair workstream established.
- Rocket Dev architectural boundary established.
- Production baseline investigation initiated.
- Deployment containment options identified.
- Outstanding decisions documented.

The distinction between approved architectural direction and deferred implementation remains appropriate.

Conditions

Before final approval of PR #1:

1. Verify the actual documentation diff.
2. Confirm the PR remains documentation-only.
3. Complete the outstanding batch ADR text verification.
4. Incorporate the rulings in this document.
5. Resolve or explicitly defer outstanding decisions.
6. Revalidate the documentation against the eventual repaired main baseline.

Phase 0A may be recorded as complete for planning purposes.

PR #1 remains unapproved for merge.

---

Decision 2 — Production containment Option 1

RULING: APPROVE WITH MODIFICATIONS

Approve the proposed direction:

- Establish a dedicated "release" branch.
- Use "release" as the designated Vercel production branch.
- Retain "main" as the protected integration branch.
- Prevent unauthorized direct pushes to both branches.
- Finalize required CI checks after the CI repair.

This approach is consistent with the master architecture's production protection requirements and future Rocket Dev development governance.

However, implementation must satisfy the following conditions.

2.1 Confirm the actual live baseline first

The "release" branch must originate from the commit actually serving the public production hostname.

Do not automatically use "b86d437" or "7f6bf2f".

Current evidence establishes:

- Deployment documentation identifies "b86d437".
- GitHub reports a successful Production deployment associated with "7f6bf2f".
- The GitHub deployment target is a deployment-specific hostname.
- Public custom-domain assignment is reportedly manual.

Therefore, the actual public production commit remains unresolved.

Clayton must confirm the public production alias and its associated deployment in Vercel.

Record:

- Vercel project identifier.
- Connected Git repository.
- Current production branch.
- Public production hostname.
- Deployment identifier.
- Deployment-specific hostname.
- Deployed Git commit SHA.
- Current custom-domain assignment.
- Relevant automatic deployment settings.

Repeat the applicable verification for the PM dashboard.

2.2 Verify Vercel behaviour before changing settings

Do not assume changing the configured production branch is operationally inert.

Determine whether any of the following could trigger a build, production promotion or public-domain reassignment:

- Creating the "release" branch.
- Changing the Vercel production branch.
- Changing Git integration settings.
- Changing deployment protection settings.
- Updating branch-specific environment variables.
- Promoting an existing deployment.
- Modifying custom-domain assignments.

The containment procedure must explicitly identify expected effects and verification steps.

Do not perform a test push to discover production behaviour.

2.3 Preserve the existing production deployment

The containment operation must not unintentionally:

- Change the deployment serving the public hostname.
- Deploy accumulated main changes.
- Change production environment variables.
- Modify production databases.
- Enable disabled reminders or notifications.
- Change application behaviour.

Capture the production baseline before the operation and verify it again afterward.

If the proposed configuration change necessarily triggers a production build or deployment, stop and request separate authorization.

2.4 Branch protection

The intended branch responsibilities are:

Feature branches
- Isolated implementation.
- Agent development.
- Pull requests.
- Testing and preview deployments.

Main
- Reviewed integration branch.
- Required CI checks once repaired.
- No unauthorized direct pushes.
- No automatic public production release.

Release
- Controlled production release branch.
- Restricted updates.
- Explicit release authorization.
- Verified release contents.
- Production deployment eligibility.

Protect both "main" and "release" against unauthorized direct pushes.

Evaluate available GitHub branch protection and ruleset capabilities before finalizing the implementation.

Any bypass permissions must be restricted and documented.

2.5 Release promotion procedure

Document how approved changes move from "main" to "release".

The release procedure must identify:

- Exact candidate commit.
- Changes relative to current production.
- CI results for the candidate.
- Database migration requirements.
- Environment configuration changes.
- Release authorization.
- Deployment verification.
- Public hostname verification.
- Smoke tests.
- Recovery procedure.

A successful merge into "main" must not constitute production release authorization.

This distinction must remain enforceable when Rocket Dev eventually initiates coding agents.

2.6 Correct the proposed rollback procedure

The proposed rollback statement:

"Point Production back to main."

is not approved as a general rollback procedure.

Because main contains potentially unreleased application changes, restoring main as the production branch could reintroduce the original deployment risk.

Distinguish between:

Configuration rollback — Restoring previous deployment settings if the containment configuration fails.

Application rollback — Restoring a previously verified deployment or known-good production commit.

The preferred recovery procedure should preserve or restore the previously verified public deployment without automatically releasing the contents of main.

Any restoration of main as the production branch requires verification of its contents and separate authorization if deployment could occur.

Decision status

Containment Option 1 is approved as the selected architectural direction.

The actual configuration change remains subject to:

- Confirmed production baseline.
- Verified platform behaviour.
- Reviewed implementation instructions.
- Clayton's explicit authorization.

---

Decision 3 — ADR-012 commercial-shell identity

RULING: SEPARATE RULING REQUIRED — LIMITED SCOPE

The commercial-shell identity should receive an explicit ruling because it affects product boundaries and potentially future authentication, onboarding, branding and deployment decisions.

However, previously approved product principles must not be reopened unnecessarily.

The following principles are already established:

1. Rocket Core is the central intelligence and orchestration system.
2. The personal interface may be a richer native Android application.
3. The commercial interface may be a simpler PWA.
4. Both interfaces should use the same underlying Core architecture.
5. Feature parity is not required.
6. Existing communicator functionality should be reused where appropriate.
7. Interfaces must not become the authoritative owners of Core intelligence, memory or orchestration.

Architectural ruling

Approve the existing communicator as the initial interface and commercial-shell implementation candidate.

Do not require a new commercial frontend merely to establish a separate product identity.

The communicator may evolve into the commercial Rocket Core interface while continuing to support existing functionality.

The following decisions remain separate:

- Final customer-facing product name.
- Whether Rocket Communicator remains a standalone branded application.
- Whether the commercial shell is branded Rocket Core.
- Commercial domain names.
- Customer onboarding experience.
- Subscription and billing structure.
- Commercial authentication configuration.
- Whether the personal and commercial interfaces eventually require separate frontend repositories.

These decisions do not need to block Phase 0 or the initial three-stage MVP.

Required ADR-012 treatment

Update ADR-012 to distinguish:

- Approved interface architecture.
- Initial implementation using the communicator.
- Deferred commercial branding decisions.
- Deferred commercial distribution decisions.

If ADR-012 contains additional consequential decisions not described in the supplied summary, provide its complete text for separate review.

Do not interpret this ruling as approval of unseen ADR provisions.

---

Decision 4 — Prepare containment instructions and CI repair proposal

RULING: APPROVE

After Clayton confirms the public production deployment and Vercel Git bindings, Rocket Core Architecture may prepare the detailed containment procedure.

This authorization permits preparation and review only.

It does not authorize applying the changes.

Required containment procedure

The procedure should contain:

1. Confirmed starting configuration.
2. Confirmed production and main commit SHAs.
3. Exact repository and Vercel project.
4. Proposed release branch starting commit.
5. Branch creation instructions.
6. Branch protection configuration.
7. Vercel production branch configuration.
8. Expected behaviour at each step.
9. Potential deployment triggers.
10. Verification after each consequential step.
11. Explicit stop conditions.
12. Configuration recovery procedure.
13. Application recovery procedure.
14. Final expected repository state.
15. Final expected production state.

Where possible, prepare instructions Clayton can execute directly through GitHub and Vercel without granting additional agent privileges.

If any step requires CLI access, API credentials or elevated permissions, document the requirement without exposing credentials.

CI repair proposal

Following containment planning, prepare a separately scoped CI repair proposal.

The CI proposal must identify:

- Existing failing tests.
- Root causes.
- Proposed test changes.
- Independent timezone conformance fixtures.
- Runtime compatibility checks.
- Android SDK setup correction.
- Expected affected files.
- Expected unaffected application behaviour.
- Test commands.
- Required CI jobs.
- Regression risks.
- Merge prerequisites.
- Production deployment restrictions.

The CI repair proposal may be prepared while containment awaits authorization.

Implementation and merging remain separately authorized activities.

---

Decision 5 — ADR-007 relabel and owner-person capability gap

RULING: APPROVE WITH CLARIFICATIONS

ADR-007: Working-context-only memory

The relabeling of "store only working context" as a temporary MVP restriction is correct.

This aligns with the master architecture.

Rocket Core's initial implementation does not need to include the full persistent memory system.

However, the documentation must preserve the distinction between:

- Temporary conversational context.
- Persistent workflow state.
- Approval records.
- Execution audit records.
- Long-term personalized memory.
- Organizational knowledge.
- Research knowledge.
- Historical case knowledge.
- Development knowledge.

The temporary working-context restriction must not prevent persistence of records required for safe workflow execution, approval enforcement or auditability.

It must also not establish a permanent prohibition on long-term memory.

The full memory architecture remains a target-state capability.

Do not build the complete memory engine during Phase 0.

Owner-person capability gap

The documented treatment is correct.

Current evidence indicates:

- No dedicated owner-person entity in the inspected PM schemas.
- Property-level owner email and telephone fields.
- An organization membership role named OWNER that represents a billing or organizational role rather than property ownership.

These are distinct concepts and must not be conflated.

Do not:

- Create a duplicate owner database within Rocket Core.
- Treat an organization OWNER role as a property owner.
- Infer owner identity from an email address without verification.
- Expand Stage 1 into owner management.
- Represent the available contact fields as a complete owner-person record.

The PM application remains the intended authoritative owner of property ownership information.

The missing owner-person model is an application capability gap.

When an owner-related capability is eventually required, evaluate the appropriate PM data model and ownership relationships through a separate development proposal.

Stage 1 example correction

Where an existing example refers to identifying the owner of a property, Stage 1 should distinguish between:

- Resolving the property.
- Recording a task involving the owner.
- Retrieving available owner contact fields.
- Resolving a verified owner-person entity.

The first two may be supported without a dedicated owner-person model.

The latter operations depend on actual available capabilities and data quality.

Rocket Core must accurately report unavailable information rather than inventing an owner identity.

---

2. ADDITIONAL REVIEW FINDINGS

2.1 Production baseline discrepancy

The discrepancy between the documented production SHA and GitHub's latest successful Production deployment is a material finding.

Do not classify either SHA as definitively live until the public hostname is traced to its actual Vercel deployment.

The reported difference of 15 commits and 59 files is significant enough to require a formal release review.

The reported changes include:

- Gmail history-sync reliability.
- Failed recipient handoff recovery.
- Gmail review source identifier alignment.
- Web and Android changes.
- Android 0.9.4-rc1.
- Deployment documentation changes.

These changes must not be incidentally released through a documentation merge.

Once the actual live SHA is confirmed, regenerate the production-to-main comparison against that SHA.

The previously reported comparison may become obsolete if "b86d437" is not actually serving production.

Also distinguish the web production deployment from any independently distributed Android application build.

A repository commit or Vercel deployment does not establish which Android application version is installed on Clayton's phone.

2.2 Reminder timezone audit

The reported reminder audit is encouraging.

The following findings align with the approved timezone architecture:

- IANA timezone usage.
- Per-schedule timezone storage.
- Local wall-clock scheduling.
- No reported fixed-offset scheduling assumptions.
- UTC-based calendar arithmetic rather than hard-coded local offsets.
- Disabled notification delivery.

However, the audit does not establish complete runtime correctness.

Before approving reminder delivery, verify:

- Actual recurrence behaviour.
- Relative-date interpretation.
- Runtime timezone compatibility.
- Existing persisted schedules.
- Behaviour around applicable timezone transitions.
- Presentation-layer timezone labels.
- Consistency between scheduling and display.
- Notification delivery timing.

The seven failing tests may reflect obsolete expectations, but their failure alone does not establish that the application is correct.

Use independently verified timezone conformance fixtures.

Do not merely update assertions to match the currently installed ICU implementation.

No reminder delivery or scheduling behaviour changes are authorized by this review.

2.3 Public PM repository security

The absence of committed ".env" files or detected live "pmctx_" tokens is useful preliminary evidence.

It is not a complete security audit.

Before authorizing production PM access, conduct an appropriately scoped review covering:

- Current tracked files.
- Relevant Git history.
- Hard-coded credentials.
- Public configuration.
- Sensitive sample data.
- Database connection information.
- Build artefacts.
- Client-exposed environment variables.
- Context route authentication.
- Authorization enforcement.
- Organization and property isolation.
- Read-only access guarantees.

Use approved secret-scanning methods.

Do not print detected credentials into agent reports or architecture documents.

If potentially exposed credentials are identified, report the finding securely and propose appropriate remediation.

Do not rotate production credentials without authorization unless an established incident-response policy permits it.

2.4 Rocket Dev compatibility

The contract-only Rocket Dev boundary is accepted.

The proposed release branch architecture is particularly appropriate for future development automation.

When Rocket Dev is eventually implemented:

- Coding agents should work in isolated branches or worktrees.
- Development authorization should not imply merge authorization.
- Merge authorization should not imply production release authorization.
- Production release should remain a distinct controlled operation.
- Coding agents should not be able to modify their own deployment safeguards.
- Newly developed capabilities should not become operational until verified and registered.

No Rocket Dev implementation is authorized during this phase.

---

3. UPDATED PHASE STATUS

| Phase | Status |
|---|---|
| Phase 0A: Documentation revision | Accepted |
| Phase 0B: Production baseline verification | In progress; external verification required |
| Phase 0C: Deployment containment | Direction approved; preparation authorized; application pending |
| Phase 0D: CI repair | Proposal preparation authorized; implementation pending |
| Phase 0E: Final branch protection | Pending |
| Phase 0F: Controlled integration | Pending |
| Phase 0G: Pure Core module | Pending |
| Phase 0H: PM stub rename | Pending |
| Phase 0I: Exit gate | Pending |

PR #1 remains unmerged.

No production deployment is authorized.

---

4. IMMEDIATE NEXT ACTIONS

Rocket Core Architecture

1. Record these rulings.
2. Update ADR-012 with the approved interface architecture and deferred branding decisions.
3. Preserve ADR-007 as a temporary MVP memory restriction.
4. Preserve the owner-person capability gap without expanding Stage 1.
5. Update the containment proposal with the corrected rollback requirements.
6. Prepare a concise Vercel verification checklist for Clayton.
7. Continue batch ADR text verification.
8. Prepare the scoped CI repair proposal without implementing it.

Clayton

Verify the following in Vercel.

Communicator
- Connected Git repository.
- Configured production branch.
- Public production domain.
- Deployment currently serving that domain.
- Git commit associated with that deployment.
- Whether production-domain assignment is automatic or manual.
- Relevant deployment settings.

PM dashboard
- Connected Git repository.
- Configured production branch.
- Public production domain.
- Deployment currently serving that domain.
- Associated Git commit.
- Relevant environment and integration configuration, without disclosing secret values.

Provide the verified findings to Rocket Core Architecture.

Cursor

Until separately authorized:
- Documentation changes only.
- Read-only repository inspection.
- Read-only configuration verification where permitted.
- CI repair planning.
- Containment procedure preparation.

Do not:
- Merge PR #1.
- Create or modify production branches.
- Change Vercel settings.
- Modify application code.
- Deploy software.
- Modify production data.
- Enable reminder delivery.
- Perform live PM business-data reads.

---

5. AUTHORIZATION MATRIX

| Requested decision | Ruling |
|---|---|
| 1. Accept Phase 0A | APPROVE |
| 2. Containment Option 1 | APPROVE WITH MODIFICATIONS |
| 3. ADR-012 separate ruling | REQUIRED; limited architectural ruling provided |
| 4. Prepare containment and CI repair proposals | APPROVE |
| 5. ADR-007 relabel | APPROVE WITH CLARIFICATION |
| 5. Owner-person gap handling | APPROVE |
| Apply containment settings | NOT YET AUTHORIZED |
| Implement CI repair | NOT YET AUTHORIZED |
| Merge PR #1 | NOT AUTHORIZED |
| Deploy production | NOT AUTHORIZED |
| Begin Stage 1 | NOT AUTHORIZED |

---

6. FINAL OUTCOME

PHASE 0A ACCEPTED.

PHASE 0B VERIFICATION AND PHASE 0C PLANNING AUTHORIZED.

The architecture remains aligned with the approved Rocket Core vision.

No fundamental architectural redesign is required.

The immediate blocker is external verification of the actual public production deployments and Vercel Git bindings.

Resolve that blocker before applying deployment containment.

The development team should continue exercising the same restraint demonstrated during the documentation revision.

The objective remains a lean, verified architectural foundation followed by the original three-stage operational MVP.

Rocket Core understands, remembers, decides and coordinates.
Rocket applications execute.
Rocket Dev identifies and coordinates software improvements.
Rocket Core Architecture protects architectural integrity.
The user retains ultimate authority.
