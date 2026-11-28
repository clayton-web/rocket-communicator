# Phase 0B — production baseline (read-only)

The public hostname was traced through the Vercel API on 2026-11-28 with Clayton-approved team access. Source: the verification note kept with the Phase 0B/0C/0D ruling. No Vercel setting was changed. No production env value was read. A web deployment is not the Android build installed on Clayton's phone.

`docs/DEPLOYMENT.md` still records live SHA `b86d437`. That document is stale. `b86d437` was never a Vercel deployment. The fifteen-commit comparison from that SHA is withdrawn.

## API-verified communicator values

| Item                              | Value                                                                               | How known                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Project                           | `rocket-communicator-web`, `prj_7IVZdf2udKAJyNwllTHYDhiwLbVo`                       | API                                                                        |
| Team                              | `team_mLg1OMWjytxdZLsA4kY9m5o4` / `claytons-projects-37065b04`                      | API                                                                        |
| Public host                       | `rocket-communicator-web.vercel.app`                                                | API alias                                                                  |
| Live deployment                   | `dpl_35AdfiQtbNdqMHiFmSwRE1YZbkcE`                                                  | API, the deployment the public host serves                                 |
| Live SHA                          | `c6a5a0768fd41981f1c336a827d12c33780198f5`                                          | API, 2026-08-18, "fix(handoff): expose owner recovery for failed delivery" |
| Own hostname                      | `rocket-communicator-3p7rztygu-claytons-projects-37065b04.vercel.app`               | API                                                                        |
| Later production deploy of `main` | `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` on `dpl_9oWbnQQp7yE4A9ciaaJ6wCS1gDKE`    | API. On the git-main alias only. Not the public host                       |
| `b86d437`                         | Never deployed                                                                      | API deployment list                                                        |
| Rollback candidate                | `isRollbackCandidate` true only on the live public deployment                       | API                                                                        |
| Stale aliases                     | Team and user aliases still point at `b2e0848` (`dpl_7X5r5ypWbq6ipmWMpver6p99p5Xz`) | API                                                                        |
| Vercel Authentication             | On, `all_except_custom_domains`                                                     | API. The public host is `*.vercel.app`                                     |
| `ENABLE_REMINDER_DELIVERY`        | Name exists, production target only                                                 | API key list. Value unread                                                 |
| Plan                              | Hobby                                                                               | API                                                                        |

## Inferred, not returned by the API

Explicit production-branch field, root directory, ignored build step, and the auto-assign toggle were absent from the payload. Behaviour observed: the public hostname did not follow the two later `main` production deploys; the git-main alias did. Treat production branch as `main` and public assignment as non-automatic until Clayton confirms those four fields in the UI. GitHub branch protection and rulesets are also UI checks; the rulesets API returned an empty list and a later protection read was HTTP 403.

## API-verified PM values

| Item                          | Value                                                                                               | How known                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Project                       | `rocket-pm-dashboard-app`, `prj_JbBrEP2EkalcyH062LAY0s6c5yy9`                                       | API                                                   |
| Connected repo                | Public `clayton-web/rocket-pm-dashboard`, not the private May 2026 `rocket-pm-dashboard-app` repo   | API                                                   |
| Public host                   | `rocket-pm-dashboard-app.vercel.app`                                                                | API                                                   |
| Live deployment               | `dpl_Hekq6eQbyjbQHjqcKankfhRtvECQ`                                                                  | API                                                   |
| Live SHA                      | `886ddbd8ac12d53fccd247a6289bec8559f685a7`                                                          | API                                                   |
| Own hostname                  | `rocket-pm-dashboard-obf4cb7s3-claytons-projects-37065b04.vercel.app`                               | API                                                   |
| Assignment                    | Aliases update with the latest production deployment. Every `main` push is released. No containment | API alias history                                     |
| Vercel Authentication         | On                                                                                                  | API                                                   |
| `BRIEFING_AUTOMATION_ENABLED` | Name exists                                                                                         | API key list. Value unread. No `pmctx` env name found |

PM containment is an open decision. See [OPEN-DECISIONS.md](OPEN-DECISIONS.md).

## Live communicator SHA to `main`

`c6a5a0768fd41981f1c336a827d12c33780198f5`..`7f6bf2f5e6eae8af48619db2a62f7996d98f3024` is two commits and thirteen files, all under `apps/android/`:

| Commit    | What                                           |
| --------- | ---------------------------------------------- |
| `7575a01` | fix(android) recover failed recipient delivery |
| `7f6bf2f` | chore(android) cut 0.9.4-rc1                   |

Web owner-recovery is already in the live commit `c6a5a07`. The web deployment is not the Android build on the phone.

## Git SHAs still useful

Recorded 2026-11-28 from git and the GitHub API. No test push, no Vercel setting change, no authenticated PM read.

## SHAs

| Item                                                       | SHA                                        | Source                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Communicator `main`                                        | `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` | `git rev-parse main` in this workspace, matches GitHub `main`                                                                                                                                                                                                      |
| PR #1 base                                                 | `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` | Pull request base is `main`                                                                                                                                                                                                                                        |
| PR #1 head                                                 | `7ea7acf6820a245361a3e3d9241cb77221334cf4` | This branch. Parent `bdc8df6`                                                                                                                                                                                                                                      |
| Production SHA in `docs/DEPLOYMENT.md`                     | `b86d4370296f9991a24a825f5676ce2315473c25` | Operations document § Current production state. Not re-read from the Vercel dashboard                                                                                                                                                                              |
| Latest GitHub Deployment with `environment=Production`     | `7f6bf2f5e6eae8af48619db2a62f7996d98f3024` | Deployment `5975923457`, created 2026-08-19T04:16:13Z, status `success`. `target_url` is `https://rocket-communicator-5ud5nl2ba-claytons-projects-37065b04.vercel.app`, a deployment hostname, not the documented public host `rocket-communicator-web.vercel.app` |
| Earlier GitHub Production deployment of the documented SHA | `b86d4370296f9991a24a825f5676ce2315473c25` | Deployment `5936928371`, 2026-08-17                                                                                                                                                                                                                                |

`docs/DEPLOYMENT.md` also says `autoAssignCustomDomains=false`. The API observation matches a public hostname that did not follow later production deploys. The four UI fields named above are the remaining check.

These rows are application and documentation history on `main`, not changes from PR #1. PR #1's own diff against `main` is `docs/rocket-core/**` plus `.prettierignore` from the earlier commit. The unreleased range is the two Android commits above, not this withdrawn table.

## Deployment triggers, as documented

Push to communicator `main` is documented to build and promote with no inspection gate (`docs/DEPLOYMENT.md`, `README.md`). GitHub branch protection on `main` is off. Root `vercel.json` is `{}`. CI (`.github/workflows/ci.yml`) tests and does not deploy. External cron-job.org jobs are separate and are not created by a git push.
