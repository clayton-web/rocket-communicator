# Phase 0C — deployment containment

Option 1 is the **approved direction**. Applying it is **not authorized**. Do not create `release`, do not change Vercel, and do not change GitHub settings from this document.

Sources for trigger behaviour, read 2026-11-28:

- [Deploying Git repositories](https://vercel.com/docs/git) — a production deployment is created when commits land on the configured production branch; the branch is changed under Project Settings → Environments → Production → Branch Tracking.
- [Environments](https://vercel.com/docs/deployments/environments) — with auto-assign custom production domains off, a production-branch deployment is staged and does not serve the public domain until promotion.
- [Promoting deployments](https://vercel.com/docs/deployments/promoting-a-deployment) — Promote assigns production domains without a rebuild. Instant rollback reassigns domains to an earlier deployment that has served production traffic. Promote of a preview rebuilds.
- [Project settings — Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings) — every commit to the connected repo builds unless the ignore command exits 0. A repeated SHA does not create a new deployment.
- [Vercel for GitHub](https://vercel.com/docs/git/vercel-for-github) — pushes and merges to the production branch are made live on custom domains when those domains are assigned from the project domains dashboard.

`docs/DEPLOYMENT.md` in this repo already says `autoAssignCustomDomains=false` and that a push to `main` promotes. The API observation is that the public hostname did not follow later production deploys. The explicit toggle is still a UI check.

## 4. Safeguards from the Phase 0B/0C/0D ruling

These sections are the procedure. Applying them is not authorized.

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

## PM containment — open decision

PM project `prj_JbBrEP2EkalcyH062LAY0s6c5yy9` currently releases every `main` push onto `rocket-pm-dashboard-app.vercel.app`. A containment release, if the director later approves one, would start at `886ddbd8ac12d53fccd247a6289bec8559f685a7` (`dpl_Hekq6eQbyjbQHjqcKankfhRtvECQ`). Scope and order relative to the communicator are not decided. Do not apply PM containment from this document.

## Clayton's remaining UI checklist

These were not in the API payload. Check them in the Vercel and GitHub websites. Do not change them while checking.

- Explicit production-branch field, communicator and PM.
- Root directory.
- Ignored build step.
- Auto-assign custom production domains toggle.
- Production cron jobs or scheduled functions.
- Preview versus production env target separation, beyond the key names already listed.
- GitHub branch protection and rulesets on `main`, as the UI shows them.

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

## Procedure template (15 sections)

Clayton runs this in the GitHub and Vercel websites after he authorizes it. Placeholders stay blank until the checklist is filled. No CLI is required for the steps below. Creating the branch from a non-default SHA in the website may be missing; if the UI cannot start `release` at the live SHA, stop. That step needs a git client and a credential Clayton already has. Do not paste the credential into a doc or a chat. This agent must not create the branch.

1. **Starting configuration.** Copy section 4.1.
2. **SHAs.** Public production SHA: `c6a5a0768fd41981f1c336a827d12c33780198f5`. `main`: `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` as of this note; re-copy `git rev-parse main` the day you act.
3. **Project.** GitHub `clayton-web/rocket-communicator`. Vercel project `prj_7IVZdf2udKAJyNwllTHYDhiwLbVo`. Do the communicator project only. PM containment is an open decision and is not part of this sitting.
4. **Release starting commit.** `c6a5a0768fd41981f1c336a827d12c33780198f5`. Not `b86d437` and not `7f6bf2f`.
5. **Protect before the production-branch switch.** Where the platform allows a rule before the branch exists, set it first (section 4.3). Settings → Rules → Rulesets, or Branches → Branch protection rules. Require a pull request. Do not allow bypass except Clayton, and write that exception down. Do not require the red CI checks until Phase 0E.
6. **Create `release`.** In GitHub → Code → Branches → New branch. Name `release`. Set the source to the SHA in step 4. If the page only offers existing branch names and not that SHA, stop. Expected effect: preview deployment at most; production domain unchanged (2.2). Verify the SHA. Then confirm protection on `release` and on `main` is active before the next step. If rules can only be created after the branch exists, keep that interval short and do not push anything else during it.
7. **Vercel production branch.** Only after step 6. Settings → Environments → Production → Branch Tracking. Change the branch to `release`. Save. If the dialog says it will deploy or assign a domain, cancel and stop.
8. **Expected behaviour.** Public hostname still serves `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`. `main` pushes create previews only.
9. **Triggers to avoid.** Do not promote, do not edit env vars, do not edit domains, do not press Redeploy. See 2.2 and section 4.5.
10. **Verify.** Reload the deployment that was Current. SHA `c6a5a0768fd41981f1c336a827d12c33780198f5` and deployment id `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE` unchanged. Open `rocket-communicator-web.vercel.app`. It must be that same deployment.
11. **Stop** if any id changed, a build started, or an env var or domain page was saved.
12. **Configuration recovery.** Set Branch Tracking back to the previous branch name from step 1. Do not redeploy. Do not point production at `main`.
13. **Application recovery.** If the hostname moved, Instant Rollback to `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`. Do not point production at `main`.
14. **Repository end state.** `release` exists at `c6a5a0768fd41981f1c336a827d12c33780198f5`. `main` is unchanged. PR #1 is still open.
15. **Production end state.** Same public SHA and deployment id as step 1. Reminder flags unchanged. No new production env vars.
