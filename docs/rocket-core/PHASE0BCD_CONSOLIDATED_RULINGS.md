# ROCKET CORE ARCHITECTURE — Director Review: Consolidated Phase 0B, 0C and 0D Rulings

Issued by the architecture director (ChatGPT) and relayed by Clayton Beckler on 2026-11-28. Transcribed faithfully: some lists are condensed, but every ruling, condition and authorization is preserved.

## Overall outcome

APPROVED WITH CONDITIONS — PROCEED WITH CONTAINMENT AND COMPLETION OF CI REPAIR.
No fundamental Rocket Core architectural changes are required.

Immediate objectives:

1. Complete production baseline verification.
2. Establish controlled production release boundaries.
3. Restore all four required CI checks.
4. Complete controlled integration of PR #2 and then PR #1.
5. Progress to the pure Rocket Core module.

Do not reopen previously resolved architectural decisions without material new evidence.

## A. Phase 0B production verification — ACCEPT WITH RESIDUAL VERIFICATION REQUIREMENTS

The API-verified findings are accepted as the authoritative deployment baseline for planning purposes.

**A1. Communicator baseline**

- Repository clayton-web/rocket-communicator; Vercel project rocket-communicator-web (prj_7IVZdf2udKAJyNwllTHYDhiwLbVo).
- Public host rocket-communicator-web.vercel.app serves dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE, commit c6a5a0768fd41981f1c336a827d12c33780198f5, deployed Aug 18, 2026.
- Current main is 7f6bf2f. The earlier assumption that b86d437 was serving production is superseded.
- Production to main is 2 commits, 13 files, +806/−21, all under apps/android: 7575a01 (Android return-to-owner recovery) and 7f6bf2f (Android 0.9.4-rc1).
- The public host not following main reduces the immediate risk. It does not remove the need for formal containment.

**A2. PM baseline**

- Repository clayton-web/rocket-pm-dashboard (public); Vercel project rocket-pm-dashboard-app (prj_JbBrEP2EkalcyH062LAY0s6c5yy9); production commit 886ddbd8ac12d53fccd247a6289bec8559f685a7. The binding is accepted as verified.
- The private May 2026 repository must not be modified or deleted merely because it is not the current production source. Its status is a separate repository-disposition matter.

**A3. Remaining UI verification (Clayton)**
These stay open until Clayton checks them:

- explicit Vercel production branch;
- root directory;
- ignored build step;
- automatic production-domain assignment or promotion settings;
- GitHub branch protection;
- GitHub rulesets;
- effective admin bypass permissions;
- actual production reminder delivery configuration.

Do not convert inferred settings into verified facts. These checks are mandatory preflight requirements for Phase 0C execution.

**A4. Environment variables**

- An environment variable existing does not establish its effective value.
- Clayton must verify the effective production values of ENABLE_REMINDER_DELIVERY, BRIEFING_AUTOMATION_ENABLED and any other notification-sending flag. Record only enabled/disabled, and never copy credentials or sensitive values into documentation.
- Verify whether configuration has changed since the serving deployment was built; current settings may not match what an older deployment embeds.
- If delivery is unexpectedly enabled, report it before any reminder-related work.
- No flag changes are authorized.

**A5. Preview environment safety**

- Production-only scoping of DATABASE_URL, CRON_SECRET and ENABLE_REMINDER_DELIVERY is encouraging but not sufficient proof of isolation.
- Verify that previews cannot reach production through any of:
  - alternative database credentials;
  - shared variables;
  - external integration credentials;
  - Gmail or other communication services;
  - default fallbacks;
  - hard-coded endpoints;
  - background processing;
  - build-time scripts;
  - other authentication mechanisms.
- Vercel Authentication does not establish data isolation. Keep the verification proportionate.

**Disposition:** primary baseline ACCEPTED; residual configuration verification OPEN; Phase 0C execution subject to preflight.

## B. Communicator Phase 0C containment — APPROVE FOR CONTROLLED OWNER EXECUTION AFTER PREFLIGHT

- The release branch must originate from exactly c6a5a0768fd41981f1c336a827d12c33780198f5, not from current main.

**B1. Why containment is still needed**
Main can still generate production deployments. Those deployments can:

- use production-scoped variables;
- run production builds;
- become eligible for promotion;
- be reachable through deployment aliases;
- cause side effects;
- be promoted by accident.

A production deployment and a public-domain promotion are distinct events.

**B2. Authority**

- Clayton may execute after completing the UI checks and confirming the settings match the procedure's assumptions.
- Cursor is limited to preparing instructions, read-only verification, reviewing evidence, documentation and reporting.
- Cursor may NOT:
  - create the release branch;
  - modify rulesets or branch protection;
  - change Vercel production settings;
  - promote deployments;
  - reassign aliases;
  - modify production environment variables.
- Do not expand agent permissions to automate this.

Supersession, 2026-12-01. [rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md](rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md) supersedes the blanket restriction in this section on expanding agent permissions, automating containment, and delegating configuration changes. It does not supersede the stop conditions, recovery and rollback requirements, production verification, the separate Communicator and PM authorization gates, explicit merge authorization, or explicit production deployment authorization ([rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md](rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md) §7). This note grants no credentials and authorizes no production change by itself. Operative rule: a bounded, specifically authorized work package may be executed by Grok with least-privilege credentials. Cursor holds no credentials and stays on documentation and review. Clayton performs account-owner or personal-authentication steps. The Vercel production-branch switch is currently one of those steps when the connector cannot do it.

**B3. Sequence**

1. Complete the outstanding UI verification.
2. Reconfirm the public deployment and its exact SHA.
3. Reconfirm current main and the open PR baselines.
4. Verify the previously serving deployment is still available for recovery.
5. Put interim branch restrictions in place.
6. Create release from the verified SHA.
7. Verify release points to the intended commit.
8. Verify release protection.
9. Verify main protection or interim push restrictions.
10. Change the Vercel production branch to release.
11. Verify the public host still points to the intended deployment.
12. Verify the production environment configuration is unchanged.
13. Run a non-destructive smoke check.
14. Record the final configuration and deployment evidence.

Where GitHub allows rules to target a branch before it exists, set them before creating the branch. If the UI or platform behaviour differs materially from this procedure, stop and report.

**B4. Stop if:**

- the UI proposes an unexpected deployment;
- the public alias changes unexpectedly;
- release can't be adequately protected;
- production configuration changes unexpectedly;
- undocumented deployment automation is discovered;
- the recovery path can't be verified;
- production database or external side effects become possible;
- the actual configuration contradicts the procedure.

Do not accept an unexpected deployment just to complete containment.

**B5. Recovery**

- Keep configuration recovery and application recovery separate.
- Never automatically restore main as the production branch.
- Preserve the existing public deployment as the preferred recovery reference.
- No new broad review is needed if preflight confirms the assumptions.

## C. PM dashboard containment — APPROVE NOW AS A SEPARATE CONTROLLED OPERATION

Do not defer this until Rocket Core begins PM writes. PM is an authoritative operational app and a foundational integration.

**C1. Baseline**
Create release from 886ddbd8ac12d53fccd247a6289bec8559f685a7, reconfirmed immediately before execution. If production has changed, regenerate the baseline and review the differences first.

**C2. Branch roles**
Feature branches are for development, main is the protected integration branch, and release is the controlled production branch. Required checks must reflect PM's actual workflows; don't blindly copy the communicator's CI.

**C3. Order**

1. Complete communicator containment.
2. Verify its containment and recovery evidence.
3. Prepare the PM-specific procedure.
4. Verify PM configuration and baseline.
5. Get Clayton's separate approval.
6. Apply PM containment.
7. Verify the PM public deployment and behaviour.

Never change both projects simultaneously.

**C4. Dependencies**

- PM containment does NOT block: communicator CI repair, communicator containment, communicator PR integration, or pure Core module development once its prerequisites are met.
- It MUST be complete before: the PM stub rename deployment, production PM integration changes, new PM capability deployment, PM production write integrations, and Phase 0 exit (unless an exception is explicitly approved).

**C5. Public repository**

- Verify branch protection, rulesets, repository access, credential handling, deployment permissions, secret scanning and preview isolation.
- Public visibility is not itself a vulnerability.
- Do not change visibility as part of containment; any visibility change needs a separate evaluation and approval.

**Authorization:** direction APPROVED; procedure preparation APPROVED; actual configuration changes need PM-specific preflight and Clayton's separate execution approval. Cursor may not apply production settings.

Supersession, 2026-12-01. The blanket restriction in the previous sentence is superseded on the same terms as section B2, by [rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md](rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md). PM containment remains a separate authorization gate ([rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md](rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md) §7). This note grants no credentials and authorizes no production change by itself.

## D. CI follow-up repairs — APPROVE SCOPE EXPANSION WITHIN PR #2

**D1. Android ktlint**

- Make formatting-only corrections to TaskHandoffViewModel.kt lines 486 and 493: expression-body wrapping plus any directly necessary whitespace.
- No change to handoff logic, owner recovery, control flow, API calls, error handling, state or business rules.
- Run ktlint afterwards and review the diff to confirm it is formatting-only.

**D2. Web Prettier**

- Run the repository's configured Prettier, at its pinned version, on the 9 failing files only. No repository-wide formatting.
- Do not introduce:
  - formatter upgrades;
  - configuration changes;
  - refactors;
  - unrelated import reordering;
  - logic changes;
  - schema changes;
  - migrations.
- Review each file and verify formatting hasn't changed semantics, strings, configuration values or doc meaning. Formatting packages/db files does not authorize database changes.

**D3. Commits**
Put the formatting repair in a separate commit within PR #2, after the existing timezone and SDK repair commit. Update the PR description to show the expanded scope.

**D4. Full CI**

- Rerun all four jobs: Contracts, Domain, Web and Android.
- Confirm these steps actually execute:
  - web lint;
  - web tests;
  - web build;
  - Android lint and formatting;
  - Android unit tests;
  - api-contract;
  - assembleDebug;
  - any other required steps.
- A job with skipped, disabled or bypassed steps is not passing.

**D5. Further failures**

- Formatting-only or similarly mechanical fixes that are directly necessary may be proposed as a narrow continuation.
- Behaviour defects, dependency upgrades, security changes, database changes or substantial workflow changes need separate approval.
- Don't seek broad architecture review for ordinary formatting, and don't silently fix unrelated behaviour.

**D6. Remote CI safety**
Git-connected preview builds are a separate mechanism from the workflow. Verify preview safety before further remote runs; if it can't be established, test locally and report the blocker.

**D7. Phase 0D closes when:**

1. All four jobs genuinely pass.
2. All downstream steps execute.
3. The final tested commit is recorded.
4. The changed-file list matches the approved scope.
5. The formatting is verified as non-behavioural.
6. occurrence.ts is unchanged.
7. datetime.ts is unchanged.
8. No reminder delivery flag or path is modified.
9. No production database change occurs.
10. No unauthorized production deployment occurs.
11. The remaining production runtime verification requirements are documented.

PR #2 remains unapproved for merge.

## E. BC timezone presentation label — ACCEPT TEMPORARILY, NON-BLOCKING

- "2:30 a.m. PDT" for 2026-11-01T09:30Z is acceptable while the local time and offset (−07:00) are correct. It is a presentation issue from Intl timeZoneName:'short', not a scheduling error.

**E1. Document:**

- affected function;
- runtime version;
- example timestamp;
- displayed label;
- correct local time;
- correct offset;
- expected future terminology;
- BC source;
- proposed remediation.

**E2. Restrictions**

- No datetime.ts change under the CI authorization.
- No fixed-offset scheduling.
- No occurrence.ts change.
- Do not require PCT in runtime abbreviations for scheduling tests to pass.

**E3. Future remediation options**

- PCT or "Pacific Time" where applicable;
- numeric offset display;
- generic localized names;
- updated runtime data.

Any of these must preserve historical correctness (no retroactive relabelling of PST/PDT without a policy) and keep other timezones correct.

**E4. Blocking status**

- Does not block 0D, 0C, PR #2, PR #1, pure Core work, or Stage 1 follow-up recording.
- Review the clarity of user-facing scheduling information before reminder delivery is enabled; the label alone need not block delivery if scheduling behaviour is verified.
- Production runtime timezone compatibility remains a separate open requirement.

## F. Controlled merge order — CONTAINMENT FIRST, THEN PR #2, THEN PR #1

**F1. Sequence**

1. Complete the PR #2 formatting repairs.
2. Get all four CI jobs passing.
3. Complete the communicator UI preflight.
4. Apply communicator containment.
5. Verify containment and that the public deployment is unchanged.
6. Finalize main protection and required checks.
7. Review the final PR #2 diff and tested commit.
8. Get Clayton's explicit authorization to merge PR #2.
9. Merge PR #2 into protected main.
10. Verify the resulting main SHA.
11. Verify no unauthorized deployment or promotion occurred.
12. Update PR #1 against the repaired main.
13. Resolve any documentation conflicts.
14. Incorporate the latest rulings and verified findings.
15. Rerun all checks on PR #1.
16. Confirm PR #1 is still documentation-only.
17. Get Clayton's explicit authorization to merge PR #1.
18. Merge PR #1.
19. Verify the final main state and CI.
20. Verify the public production deployment is unchanged.

PM containment proceeds separately and doesn't delay communicator integration.

**F2. Required checks**

- Use the actual GitHub status names.
- Required checks must apply to the merge candidate.
- The workflow must run for docs-only PRs where needed.
- Path filters must not leave checks permanently pending.
- Stale results must not satisfy a changed candidate.
- Admin bypass must be restricted, and direct pushes too.
- Propose the smallest fix if docs-only behaviour needs adjusting. Never disable required checks to merge PR #1.

**F3. No production release**

- Neither PR requires a public release.
- Communicator release stays at the verified baseline until a release is separately approved.
- Android-only changes are not a release authorization, and Android distribution stays separate from web deployment authorization.

**F4. Why PR #1 still needs containment**
Docs changes can still trigger deployments. The risk lies in deploying the resulting branch state, not in which files changed. This matters especially for Rocket Dev automation.

## G. Stale aliases and DEPLOYMENT.md — SEPARATE DOCUMENTATION CORRECTION FROM OPERATIONAL CLEANUP

**G1. Documentation**

- Record the corrected baseline and the stale DEPLOYMENT.md finding in PR #1, keeping its docs/rocket-core/ scope.
- After controlled integration, prepare a small docs-only DEPLOYMENT.md correction that includes the release process once containment is applied and verified. Never describe the proposed configuration as already operational.
- Don't create an extra blocking PR, and don't bypass containment or review.

**G2. Aliases**

- Defer cleanup until an inventory determines, for each alias:
  - its exact name;
  - its deployment;
  - whether it was auto-generated or manually assigned;
  - its users and integrations;
  - whether it is a recovery reference;
  - what removal would affect;
  - whether it exposes obsolete functionality.
- Do not delete historical deployments.

**G3. Timing**
Prepare a proposal after communicator containment. Execute only once ownership is understood, dependencies are checked, recovery is preserved, effects are documented and Clayton separately approves. Not a Phase 0 blocker unless a specific risk is identified.

## H. Architecture

Still accepted:

- module-first Core;
- hard import boundaries;
- the communicator as the initial interface candidate;
- shared backend contracts;
- native Android and commercial PWA differentiation;
- specialized app independence;
- configurable IANA timezones;
- deterministic property matching;
- the Level 2 autonomy cap;
- separate service and user authorization;
- a separate Core schema direction;
- deferred migrations;
- deferred reminder delivery;
- a contract-only Rocket Dev boundary.

No new ADR is needed for the corrected SHAs. Record the PM containment decision in the existing deployment-governance documentation or the relevant ADR. The master architecture is unchanged.

## I. Phase status

| Phase                       | Status                                                      |
| --------------------------- | ----------------------------------------------------------- |
| 0A Documentation revision   | Accepted                                                    |
| 0B Production baseline      | API verification accepted; UI preflight outstanding         |
| 0C Communicator containment | Approved direction; owner execution after preflight         |
| 0C PM containment           | Approved direction; separate procedure and approval         |
| 0D CI repair                | Original blockers resolved; formatting follow-up authorized |
| 0E Final branch protection  | Pending containment and green CI                            |
| 0F Controlled integration   | Pending                                                     |
| 0G Pure Core module         | Pending                                                     |
| 0H PM stub rename           | Pending                                                     |
| 0I Exit gate                | Pending                                                     |

## J. Workstreams

- **Cursor:**
  - the 2 ktlint fixes and the 9 Prettier fixes, in a separate commit in PR #2;
  - full local and permitted remote CI;
  - an evidence-based report;
  - doc updates reflecting these rulings.
  - No merge or deploy.
- **Clayton:**
  - UI verification;
  - effective flag verification;
  - confirming the procedure;
  - executing containment;
  - post-containment verification.
  - Stop on any contradiction.

Supersession, 2026-12-01. The Clayton-only execution split in this section is superseded for the blanket restriction on expanding agent permissions, automating containment, and delegating configuration changes, by [rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md](rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md). It does not supersede stop conditions, recovery and rollback requirements, production verification, the separate Communicator and PM authorization gates, explicit merge authorization, or explicit production deployment authorization ([rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md](rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md) §7). This note grants no credentials and authorizes no production change by itself. Operative split: Grok may execute a bounded, specifically authorized work package with least-privilege credentials. Cursor holds no credentials and stays on documentation and review. Clayton performs account-owner or personal-authentication steps, currently the Vercel production-branch switch if the connector cannot do it.

- **Rocket Core Architecture:**
  - record these rulings;
  - coordinate the CI scope;
  - prepare the PM containment procedure;
  - maintain the gates;
  - review the CI evidence;
  - prepare the merge sequence.
  - No new comprehensive architecture revision.

## K. Next review must contain only

1. The final PR #2 head SHA.
2. The final changed-file list.
3. All four CI results.
4. Confirmation that downstream checks executed.
5. Confirmation of formatting-only scope.
6. The communicator containment configuration.
7. The release branch SHA.
8. The main SHA.
9. The public deployment SHA.
10. Branch protection evidence.
11. The effective reminder delivery status.
12. Blockers and unexpected findings.
13. The requested merge authorization.

After integration, prepare the scoped Phase 0G pure Core module proposal.

## L. Authorization matrix

| Decision                             | Ruling                      |
| ------------------------------------ | --------------------------- |
| A: API-verified 0B baseline          | ACCEPT                      |
| A: Remaining UI verification         | REQUIRED BEFORE CONTAINMENT |
| B: Communicator release from c6a5a07 | APPROVE                     |
| B: Clayton execution after preflight | APPROVE                     |
| B: Cursor execution of containment   | NOT AUTHORIZED              |

Supersession, 2026-12-01. The matrix row "B: Cursor execution of containment | NOT AUTHORIZED" is superseded for the blanket restriction on expanding agent permissions, automating containment, and delegating configuration changes, by [rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md](rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md). It does not supersede stop conditions, recovery and rollback requirements, production verification, the separate Communicator and PM authorization gates, explicit merge authorization, or explicit production deployment authorization ([rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md](rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md) §7). This note grants no credentials and authorizes no production change by itself. The historical cell is left unchanged.
| C: PM containment during Phase 0 | APPROVE |
| C: PM release from 886ddbd | APPROVE SUBJECT TO RECONFIRMATION |
| C: PM procedure preparation | APPROVE |
| C: PM settings changes | SEPARATE OWNER APPROVAL REQUIRED |
| D: Two Android formatting corrections | APPROVE |
| D: Nine Prettier corrections | APPROVE |
| D: Same PR #2, separate commit | APPROVE |
| D: Unrelated application changes | NOT AUTHORIZED |
| E: Temporary PDT label | ACCEPT AS NON-BLOCKING |
| E: Presentation code changes | DEFER |
| F: Merge before containment | REJECT |
| F: Merge PR #2 before PR #1 | APPROVE |
| F: Actual PR merges | EXPLICIT AUTHORIZATION REQUIRED |
| G: Correct baseline documentation | APPROVE |
| G: Stale alias cleanup | DEFER |
| Production release | NOT AUTHORIZED |
| Pure Core implementation | NOT YET AUTHORIZED |
| Stage 1 implementation | NOT AUTHORIZED |

**Final:** APPROVED WITH CONDITIONS. Remaining Phase 0 work is implementation, verification and controlled integration rather than more planning. The user retains ultimate authority.

**Review limitation:** the director did not independently inspect Vercel API responses, GitHub settings, PR diffs, CI logs or effective production configuration. The UI checks and fully passing CI remain genuine prerequisites; architectural approval does not substitute for operational verification.
