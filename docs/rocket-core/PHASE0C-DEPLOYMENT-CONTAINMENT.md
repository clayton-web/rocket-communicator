# Phase 0C — deployment containment

Option 1 is the **approved direction**. Applying it is **not authorized**. Do not create `release`, do not change Vercel, and do not change GitHub settings from this document.

Sources for trigger behaviour, read 2026-11-28:

- [Deploying Git repositories](https://vercel.com/docs/git) — a production deployment is created when commits land on the configured production branch; the branch is changed under Project Settings → Environments → Production → Branch Tracking.
- [Environments](https://vercel.com/docs/deployments/environments) — with auto-assign custom production domains off, a production-branch deployment is staged and does not serve the public domain until promotion.
- [Promoting deployments](https://vercel.com/docs/deployments/promoting-a-deployment) — Promote assigns production domains without a rebuild. Instant rollback reassigns domains to an earlier deployment that has served production traffic. Promote of a preview rebuilds.
- [Project settings — Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings) — every commit to the connected repo builds unless the ignore command exits 0. A repeated SHA does not create a new deployment.
- [Vercel for GitHub](https://vercel.com/docs/git/vercel-for-github) — pushes and merges to the production branch are made live on custom domains when those domains are assigned from the project domains dashboard.

`docs/DEPLOYMENT.md` in this repo already says `autoAssignCustomDomains=false` and that a push to `main` promotes. Those two statements can both be true only for specific settings. Clayton's checklist must record which one the project actually uses.

## 2.1 Baseline to record before any change

Do not assume `b86d437` or `7f6bf2f` is the public commit. Fill [VERCEL-VERIFICATION-CHECKLIST.md](VERCEL-VERIFICATION-CHECKLIST.md).

| Field                                          | Communicator | PM dashboard |
| ---------------------------------------------- | ------------ | ------------ |
| Vercel project id                              | _blank_      | _blank_      |
| Connected Git repository                       | _blank_      | _blank_      |
| Current production branch                      | _blank_      | _blank_      |
| Public production hostname                     | _blank_      | _blank_      |
| Deployment id serving that hostname            | _blank_      | _blank_      |
| Deployment-specific hostname                   | _blank_      | _blank_      |
| Deployed Git SHA                               | _blank_      | _blank_      |
| Custom-domain assignment (automatic or manual) | _blank_      | _blank_      |
| Auto-assign custom production domains          | _blank_      | _blank_      |

After the live SHA is known, regenerate `git diff <live-sha>..main`. The `b86d437..main` summary is obsolete if that SHA is not what the public host serves. A web deployment SHA is not the Android build on a phone.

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

1. **Starting configuration.** Copy the filled 2.1 table here.
2. **SHAs.** Public production SHA: `<from checklist>`. `main`: `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` as of this note; re-copy `git rev-parse main` the day you act.
3. **Project.** GitHub `clayton-web/rocket-communicator`. Vercel project id: `<from checklist>`. Do this for the communicator project first. Repeat only the PM rows if that project is in scope; do not change PM in the same sitting.
4. **Release starting commit.** `<the SHA from step 2 that the public hostname serves>`. Not automatically `b86d437` or `7f6bf2f`.
5. **Create `release`.** In GitHub → Code → Branches → New branch. Name `release`. Set the source to the SHA in step 4. If the page only offers existing branch names and not that SHA, stop. Expected effect: preview deployment at most; production domain unchanged (2.2). Verify before continuing.
6. **Protect `release` and `main`.** Settings → Rules → Rulesets, or Branches → Branch protection rules. Require a pull request. Do not allow bypass except Clayton, and write that exception down. Do not require the red CI checks until Phase 0E. Expected effect: pushes need a pull request. No domain change.
7. **Vercel production branch.** Settings → Environments → Production → Branch Tracking. Change the branch to `release`. Save. If the dialog says it will deploy or assign a domain, cancel and stop.
8. **Expected behaviour.** Public hostname still serves the deployment id from step 1. `main` pushes create previews only.
9. **Triggers to avoid.** Do not promote, do not edit env vars, do not edit domains, do not press Redeploy. See 2.2.
10. **Verify.** Reload the deployment that was Current. SHA and deployment id unchanged. Open the public hostname. It must be that same deployment.
11. **Stop** if any id changed, a build started, or an env var or domain page was saved.
12. **Configuration recovery.** Set Branch Tracking back to the previous branch name from step 1. Do not redeploy.
13. **Application recovery.** If the hostname moved, Instant Rollback to the deployment id from step 1. Do not point production at `main`.
14. **Repository end state.** `release` exists at the live SHA. `main` is unchanged. PR #1 is still open.
15. **Production end state.** Same public SHA and deployment id as step 1. Reminder flags still off. No new production env vars.
