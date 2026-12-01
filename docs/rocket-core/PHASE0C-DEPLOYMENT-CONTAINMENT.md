# Phase 0C — deployment containment

Communicator containment is **approved for owner execution after preflight**. Operative authority, 2026-12-01, per [rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md](rulings/CONTAINMENT_AUTHORIZATION_REVISION_RULING_VERBATIM.md): a bounded, specifically authorized work package may be executed by Grok with least-privilege credentials. Cursor holds no credentials and stays on documentation and review. Clayton performs account-owner or personal-authentication steps. The Vercel production-branch switch is currently one of those steps when the connector cannot do it. This paragraph grants no credentials and authorizes no production change. Stop conditions, recovery, and the separate PM gate still apply ([rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md](rulings/CONTAINMENT_REVIEW_RULING_VERBATIM.md) §7). Do not create `release`, do not change Vercel, and do not change GitHub settings from this document alone.

Sources for trigger behaviour, read 2026-11-28:

- [Deploying Git repositories](https://vercel.com/docs/git) — a production deployment is created when commits land on the configured production branch; the branch is changed under Project Settings → Environments → Production → Branch Tracking.
- [Environments](https://vercel.com/docs/deployments/environments) — with auto-assign custom production domains off, a production-branch deployment is staged and does not serve the public domain until promotion.
- [Promoting deployments](https://vercel.com/docs/deployments/promoting-a-deployment) — Promote assigns production domains without a rebuild. Instant rollback reassigns domains to an earlier deployment that has served production traffic. Promote of a preview rebuilds.
- [Project settings — Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings) — every commit to the connected repo builds unless the ignore command exits 0. A repeated SHA does not create a new deployment.
- [Vercel for GitHub](https://vercel.com/docs/git/vercel-for-github) — pushes and merges to the production branch are made live on custom domains when those domains are assigned from the project domains dashboard.

`docs/DEPLOYMENT.md` in this repo already says `autoAssignCustomDomains=false` and that a push to `main` promotes. The API observation is that the public hostname did not follow later production deploys. The explicit toggle is still a UI check.

## 4. Safeguards from the Phase 0B/0C/0D ruling

These sections are the earlier safeguards. The sequence a specifically authorized work package may follow after preflight is “Communicator execution sequence (consolidated ruling B3)”. Grok may execute that package with least-privilege credentials. Cursor does not apply it and holds no credentials. Clayton performs the personal-authentication steps, currently the Vercel production-branch switch if the connector cannot do it. This sentence grants no credentials and authorizes no production change.

### 4.1 Preflight before creating release

Verify the public production hostname, the deployment assigned to it, the full commit SHA, the associated repository and production branch, that the deployment is available for recovery, whether additional production domains exist, whether production cron jobs or other scheduled functions are configured, preview versus production environment separation, and that previews cannot initiate unintended production side effects. Trace the public alias to its deployment rather than inferring from names or GitHub status labels.

API-verified communicator values, ready to copy. Residual UI items are the checklist at the end of this file.

| Field                                                                     | Communicator                                                          | PM dashboard                                                          |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Vercel project id                                                         | `prj_7IVZdf2udKAJyNwllTHYDhiwLbVo`                                    | `prj_JbBrEP2EkalcyH062LAY0s6c5yy9`                                    |
| Connected Git repository                                                  | `clayton-web/rocket-communicator`                                     | Public `clayton-web/rocket-pm-dashboard`                              |
| Public production hostname                                                | `rocket-communicator-web.vercel.app`                                  | `rocket-pm-dashboard-app.vercel.app`                                  |
| Deployment id serving that hostname                                       | `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`                                    | `dpl_Hekq6eQbyjbQHjqcKankfhRtvECQ`                                    |
| Deployment-specific hostname                                              | `rocket-communicator-3p7rztygu-claytons-projects-37065b04.vercel.app` | `rocket-pm-dashboard-obf4cb7s3-claytons-projects-37065b04.vercel.app` |
| Deployed Git SHA                                                          | `c6a5a0768fd41981f1c336a827d12c33780198f5`                            | `886ddbd8ac12d53fccd247a6289bec8559f685a7`                            |
| Custom-domain assignment                                                  | Public host did not follow later main production deploys (observed)   | Aliases follow the latest production deployment (observed)            |
| Production branch, root directory, ignored build step, auto-assign toggle | Not in the API payload. UI check                                      | Not in the API payload. UI check. Behaviour is auto-release of `main` |

### 4.2 Branch creation safeguards

Create `release` from the exact verified public-production commit, not current `main`. Before creation: confirm `release` does not exist; the commit exists in the connected repo; creation will not trigger unauthorized production promotion; record the starting SHA. Do not rely on deployment deduplication as a safety control. If creation unexpectedly triggers an unsafe deployment or side effect, stop and follow recovery.

Communicator starting commit: `c6a5a0768fd41981f1c336a827d12c33780198f5`.

### 4.3 Order

Apply initial protection before switching production branches. Preferred sequence, subject to platform support:

1. Record starting configuration and deployment evidence.
2. Establish applicable branch restrictions.
3. Create `release` from the verified live commit.
4. Verify the `release` SHA.
5. Verify `release` protection is active.
6. Verify `main` protection or interim push restrictions.
7. Change the Vercel production branch to `release`.
8. Verify the public hostname still serves the original approved deployment.
9. Verify the production environment is unchanged.
10. Record the resulting settings and branch state.

If GitHub rules must be created after the branch exists, document that dependency and keep the interval short. No unauthorized branch update during the procedure.

### 4.4 Release protection requirements

Ultimately: restricted update authority; review of release changes; verified release-candidate CI; no unauthorized direct pushes; no unauthorized force pushes; protection against deletion; restricted admin bypass; separate production release authorization. Protecting `main` does not protect `release`. Final required checks are configured in 0E.

### 4.5 Vercel stop conditions

Stop on: an unexpected redeployment prompt; a selected branch that is not at the confirmed live SHA; a public domain associated with another deployment; production env vars that unexpectedly change; undocumented automation; scheduled functions that may be affected; required branch protection that cannot be established; a recovery path that cannot be verified; any other unapproved production change. Do not accept an unexpected deployment prompt in order to finish configuration.

### 4.6 Recovery

Keep configuration recovery distinct from application recovery. Application recovery restores the previously verified deployment or an approved known-good release. Do not automatically restore `main` as the production branch. Do not promote an arbitrary preview as rollback. Evaluate any recovery that needs a rebuild, a promotion, an env change, or a migration for its actual effects.

Communicator application rollback target: `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`.

### 4.7 Post-containment evidence

`release` at the intended starting commit; `main` at the expected baseline; interim restrictions active; Vercel shows `release` as the production branch; the public hostname still serves the intended deployment; no unauthorized deployment; no unexpected production env change; no reminder or notification setting changes. A non-destructive smoke check of the public app is allowed. A production write is not a smoke test. Do not test containment by pushing an arbitrary commit to `main`.

### 4.8 GitHub permissions

GitHub Free eligibility is accepted as supporting evidence. The agent token's HTTP 403 on classic protection is an access limitation. Do not escalate agent permissions solely for this. Clayton may verify branch protection and rulesets in the GitHub UI and record the evidence without exposing credentials.

## Communicator execution sequence (consolidated ruling B3)

Status: **approved for owner execution after preflight**. Grok may run a bounded, specifically authorized package of these steps with least-privilege credentials. Cursor does not run them and holds no credentials. Clayton runs the personal-authentication steps, currently the Vercel production-branch switch if the connector cannot do it. This status line grants no credentials and authorizes no production change. Release starts at `c6a5a0768fd41981f1c336a827d12c33780198f5`, not at current `main`. Where GitHub can target a branch before it exists, set that rule before creating the branch. If the UI differs materially from this sequence, stop and report.

1. Complete the outstanding UI verification in the preflight checklist below.
2. Reconfirm the public deployment and its exact SHA. Planning baseline: `rocket-communicator-web.vercel.app` serves `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE` at `c6a5a0768fd41981f1c336a827d12c33780198f5`.
3. Reconfirm current `main` and the open pull-request baselines. `main` was `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` when this note was written.
4. Verify that deployment is still available for recovery.
5. Put interim branch restrictions in place.
6. Create `release` from the verified SHA. If the GitHub page cannot start a branch at that SHA, stop.
7. Verify `release` points at that commit.
8. Verify `release` protection.
9. Verify `main` protection or the interim push restrictions.
10. Change the Vercel production branch to `release` on project `prj_7IVZdf2udKAJyNwllTHYDhiwLbVo`. If the dialog says it will deploy or assign a domain, cancel and stop.
11. Verify the public host still points at `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`.
12. Verify the production environment configuration is unchanged.
13. Run a non-destructive smoke check. A production write is not a smoke test.
14. Record the final configuration and deployment evidence.

The earlier 15-step template in this file is superseded by this sequence.

### Stop conditions (B4)

Stop if the UI proposes an unexpected deployment, the public alias changes unexpectedly, `release` cannot be adequately protected, production configuration changes unexpectedly, undocumented deployment automation appears, the recovery path cannot be verified, a production database or external side effect becomes possible, or the actual configuration contradicts this procedure. Do not accept an unexpected deployment in order to finish containment.

### Recovery (B5)

Configuration recovery and application recovery stay separate. Never automatically restore `main` as the production branch. The preferred application recovery reference is the deployment that was serving the public host, `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`. No new broad review is required when preflight confirms these assumptions.

## Clayton preflight checklist

Check these in the Vercel and GitHub websites before step 1 is complete. Record the observation. Do not change a setting while checking. For flags, record only enabled or disabled. Never copy a value or a credential into a document or a chat. Also record whether configuration has changed since the serving deployment was built; current settings may not match what that older deployment embeds. If reminder delivery is unexpectedly enabled, stop and report it before any reminder-related work. No flag change is authorized.

- Explicit Vercel production branch.
- Root directory.
- Ignored build step.
- Automatic production-domain assignment or promotion settings.
- GitHub branch protection.
- GitHub rulesets.
- Effective admin bypass permissions.
- `ENABLE_REMINDER_DELIVERY`: enabled or disabled only.
- `BRIEFING_AUTOMATION_ENABLED` and any other notification-sending flag: enabled or disabled only.
- Whether those settings differ from the deployment that is serving the public host.

## PM containment procedure

Status: **prepared. Needs Clayton's separate approval before any PM setting is changed.** Direction is approved. Cursor holds no credentials and does not apply it. After that separate approval, a bounded package may be executed by Grok with least-privilege credentials. This status line grants no credentials and authorizes no production change. Do not change both projects in the same sitting. Do not change repository visibility.

### Baseline

Public repository `clayton-web/rocket-pm-dashboard`. Vercel project `rocket-pm-dashboard-app` (`prj_JbBrEP2EkalcyH062LAY0s6c5yy9`). Public host `rocket-pm-dashboard-app.vercel.app` serves `dpl_Hekq6eQbyjbQHjqcKankfhRtvECQ` at `886ddbd8ac12d53fccd247a6289bec8559f685a7`. Reconfirm that SHA immediately before execution. If production has moved, regenerate the baseline and review the difference first. `release` is created from that reconfirmed SHA, not from whatever `main` is that day.

The private May 2026 repository `clayton-web/rocket-pm-dashboard-app` is not this production source. Do not modify it and do not delete it. What to do with it is a separate disposition.

### Branch roles

Feature branches are for development. `main` is the protected integration branch. `release` is the controlled production branch. Required checks must be checks this repository actually produces. Do not copy the communicator's four CI jobs onto it.

### Required checks found

Read-only on 2026-11-28. The GitHub workflows API returned one workflow, matching the file in the public clone:

| Workflow                                                           | Job                  | When it runs                                           |
| ------------------------------------------------------------------ | -------------------- | ------------------------------------------------------ |
| Scheduled Gmail sync (`.github/workflows/daily-briefing-cron.yml`) | `schedule-and-drain` | `cron` at 14:00 and 21:00 UTC, and `workflow_dispatch` |

It does not run on `pull_request` or on push. Setting it as a required status check would leave merges pending. It posts to `https://www.rocketlogic.ca` (Gmail schedule, then the job processor). That schedule is production traffic. Containment of the Vercel production branch does not turn it off, and this document does not change it.

No pull-request CI workflow exists in that repository. Until one does, there is no GitHub Actions check name to require on a PM pull request. Other status checks, if the GitHub UI shows any, are a preflight observation, not a name copied from the communicator.

### Order

1. Complete communicator containment.
2. Verify its containment and recovery evidence.
3. This procedure is the PM-specific preparation.
4. Verify PM configuration and the baseline SHA above.
5. Get Clayton's separate approval.
6. Apply PM containment, using the same protection-before-production-branch shape as the communicator sequence, with PM's own project, host, and SHA.
7. Verify the PM public deployment and behaviour.

### What it blocks, and what it does not

PM containment does not block communicator CI repair, communicator containment, communicator pull-request integration, or pure Core module development once that module's own prerequisites are met.

It must be complete before the PM stub rename is deployed, before production PM integration changes, before a new PM capability deployment, before PM production write integrations, and before the Phase 0 exit, unless an exception is explicitly approved.

### Public-repository checks

Before execution, record branch protection, rulesets, repository access, credential handling, deployment permissions, secret scanning, and preview isolation. Public visibility is not itself a vulnerability. Do not change visibility as part of containment. A visibility change needs its own evaluation and approval.

## Controlled merge order

Neither pull request is a production release. Communicator production stays at the verified baseline until a release is separately approved. An Android-only diff is not a release authorization. Merge is not authorized by this document.

1. Complete the PR #2 formatting repairs.
2. Get all four CI jobs passing.
3. Complete the communicator UI preflight.
4. Apply communicator containment.
5. Verify containment and that the public deployment is unchanged.
6. Finalize `main` protection and required checks.
7. Review the final PR #2 diff and tested commit.
8. Get Clayton's explicit authorization to merge PR #2.
9. Merge PR #2 into protected `main`.
10. Verify the resulting `main` SHA.
11. Verify no unauthorized deployment or promotion occurred.
12. Update PR #1 against the repaired `main`.
13. Resolve any documentation conflicts.
14. Incorporate the latest rulings and verified findings.
15. Rerun all checks on PR #1.
16. Confirm PR #1 is still documentation-only.
17. Get Clayton's explicit authorization to merge PR #1.
18. Merge PR #1.
19. Verify the final `main` state and CI.
20. Verify the public production deployment is unchanged.

PM containment proceeds on its own sequence and does not delay communicator integration.

### Required checks

Use the check names GitHub shows. On this repository they are the job names in `.github/workflows/ci.yml`:

- Contracts validate, generate, drift
- Domain lint, test, build
- Web format, lint, test, build
- Android ktlint, unit tests, api-contract, debug build

That workflow triggers on every `pull_request`, and on a push to `main`. It has no `paths` and no `paths-ignore`. A documentation-only pull request starts the same four jobs. Required checks will not stay pending because a path filter skipped the workflow. They can still fail. Do not add a path filter that drops those jobs if the jobs are required, and do not disable a required check in order to merge PR #1. A stale result must not be treated as current after the candidate changes. Admin bypass and direct pushes stay restricted; the exact UI for that restriction is still Clayton's preflight.

## Stale operations document and aliases

`docs/DEPLOYMENT.md` still records live SHA `b86d437`. That SHA was never a Vercel deployment. The corrected baseline is in [PHASE0B-BASELINE.md](PHASE0B-BASELINE.md). Do not edit `docs/DEPLOYMENT.md` in this pass. After containment is applied and verified, a later docs-only correction can describe the release process. It must not describe a proposed setting as already in effect. That correction is not an extra blocking pull request and it does not bypass containment.

Alias cleanup stays deferred. Before any alias is removed, inventory each one: exact name, deployment, whether it was auto-generated or assigned by hand, who or what uses it, whether it is a recovery reference, what removal would affect, and whether it exposes obsolete functionality. Do not delete historical deployments. Team and user aliases observed at `b2e0848` (`dpl_7X5r5ypWbq6ipmWMpver6p99p5Xz`) are the known starting point, not a deletion list. Cleanup is not a Phase 0 blocker unless a specific risk is identified. Execute only after ownership is understood and Clayton approves it separately.

## Presentation label (non-blocking)

`formatOwnerDateTime` in `apps/web/lib/presentation/datetime.ts` uses `Intl.DateTimeFormat` with `timeZoneName: 'short'` and `America/Vancouver`. On Node v22.23.4, ICU 78.3, `2026-11-01T09:30:00.000Z` renders as “Nov 1, 2026, 2:30 a.m. PDT”. The local time 02:30 and the offset UTC−7 are correct under tzdb-2026e. PDT is the short name that runtime emits, not a hard-coded label. British Columbia’s year-round abbreviation is PCT (release 2026CITZ0009-001073). A later display may use PCT or “Pacific Time”, a numeric offset, a generic localized name, or newer runtime data. Any of those must keep historical PST/PDT labels accurate for dates when they applied, and must keep other zones correct. This does not block Phase 0D, containment, either pull request, the pure module, or Stage 1 recording. Review the clarity of user-facing scheduling text before delivery is enabled. No change to `datetime.ts` or `occurrence.ts` is authorized here.

## 2.1 Baseline to record before any change

The API-verified values are in section 4.1. Do not substitute `b86d437` or `7f6bf2f` for the public communicator commit. A web deployment SHA is not the Android build on a phone.

## 2.2 What can start a build, a promotion, or a domain move

| Action                                                                    | Expected effect from current Vercel docs                                                                                                                                                                                                                                                                                            | Stop?                                                                                                    |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Create a remote `release` branch at the commit already serving production | A new branch push creates a **Preview** deployment, not a production one, if `release` is not yet the production branch. Same SHA as an existing deployment should not create a second deployment ([project settings](https://vercel.com/docs/project-configuration/project-settings): a repeated SHA returns the last deployment). | Still do not create the branch until Clayton authorizes 0C. Confirm the SHA is identical before pushing. |
| Change the Vercel production branch to `release`                          | Docs say the next commit **pushed to that branch** creates a production deployment. Changing the setting alone is not described as deploying the branch tip. If the dashboard warns that it will deploy, stop.                                                                                                                      | Stop if the UI says it will build or assign the domain.                                                  |
| Change Git integration (disconnect, reconnect, change repo)               | Can create a new project linkage. The first deployment of a new project is always production ([environments](https://vercel.com/docs/deployments/environments)).                                                                                                                                                                    | Do not disconnect or re-import.                                                                          |
| Change deployment protection                                              | Docs describe who may see preview URLs. Not described as moving the production domain. Still verify the page does not offer a redeploy.                                                                                                                                                                                             | Stop if a redeploy is offered.                                                                           |
| Change branch-scoped environment variables                                | Saving an env var for Production can mark deployments outdated. Vercel may offer a redeploy. Do not accept it.                                                                                                                                                                                                                      | Stop. No env edits in 0C.                                                                                |
| Promote a deployment                                                      | Assigns production domains immediately, without rebuild, for a staged production deployment. Promoting a preview **rebuilds** with production env ([promoting](https://vercel.com/docs/deployments/promoting-a-deployment)).                                                                                                        | Do not promote.                                                                                          |
| Change custom-domain assignment                                           | Moves the public hostname to the selected deployment.                                                                                                                                                                                                                                                                               | Do not touch domains.                                                                                    |

## 2.3 Before, after, and when to stop

Before: fill the 2.1 table and save a screenshot of the deployment marked Current on the public domain. Record the SHA.

After each step below: reload that deployment page. The Current deployment id and SHA must be unchanged. The public hostname must still open the same deployment.

Stop and do nothing further if a step would build, promote, change env vars, or move the domain. Ask for a separate authorization. Do not "test" by pushing.

## 2.4 Branch jobs and GitHub controls

| Branch           | Job                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Feature branches | Agent work, pull requests, preview deployments                                                                              |
| `main`           | Reviewed integration. Required checks only after CI is repaired. No direct pushes. A merge here is not a production release |
| `release`        | Only place Vercel may treat as production. Updates only with an explicit release authorization                              |

This repository is public. GitHub's docs say branch protection and repository rulesets are both available on public repositories with GitHub Free ([rulesets availability](https://github.com/github/docs/blob/main/data/reusables/gated-features/repo-rules.md)). On 2026-11-28 the rulesets API for `clayton-web/rocket-communicator` returned an empty list. The branch object read earlier the same day reported `main` as not protected. A later protection-detail request returned HTTP 403 to this token, so this agent cannot re-read the protection rule body.

"Restrict who can push" on classic protection is an organization feature. On a personal public repo, use "Require a pull request" plus "Do not allow bypassing the above settings" if that checkbox is offered, or a repository ruleset with bypass actors limited to Clayton. Rulesets can be set Active or Disabled without deleting them, and more than one can target `main`. Classic protection allows only one rule per branch. Prefer a ruleset if the UI offers it; otherwise classic protection is enough for "no direct push." Push rulesets that block all pushes are a paid private-repo feature and are not the tool for this public repo.

## 2.5 How an approved change moves from `main` to `release`

Only after 0C is in place and Clayton has authorized that release:

1. Name the exact commit on `main`.
2. Diff it against the commit currently serving the public hostname.
3. Record CI for that commit (contracts, domain, web, android).
4. List database migrations in that range. If any exist, stop for a separate migration authorization.
5. List environment-variable changes. If any exist, stop.
6. Clayton writes an explicit release authorization for that SHA.
7. Open a pull request from `main` into `release` containing only that reviewed range. Merge it. That push is what Vercel docs say creates the production deployment.
8. Read the new deployment's SHA.
9. Confirm the public hostname serves that deployment.
10. Run the read-only smoke checks in `docs/DEPLOYMENT.md`. If the hostname did not move, do not promote by habit. Recover as in 2.6.

A merge to `main` is never a production release. Rocket Dev must not be able to collapse those two steps later.

## 2.6 Recovery

**Configuration rollback.** If a setting change fails and the public deployment is unchanged, put the production branch, domain assignment, and protection back to the values in the 2.1 table. Do not push. Do not promote.

**Application rollback.** If the public hostname moved, use Vercel's instant rollback to the deployment id recorded in 2.1 ([promoting and rollback](https://vercel.com/docs/deployments/promoting-a-deployment)). That reassigns domains to the previous production deployment. It does not deploy `main`.

Restoring `main` as the production branch is not the rollback. That can publish every commit on `main`. It needs its own authorization and a content review.

## Earlier 15-step template

Superseded by “Communicator execution sequence (consolidated ruling B3)” above. Do not follow this template. Creating `release` still needs a git client if the GitHub website cannot start a branch at a SHA. Do not paste a credential into a document or a chat. This agent must not create the branch.
