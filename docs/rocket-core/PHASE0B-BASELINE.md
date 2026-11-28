# Phase 0B — production baseline (read-only)

Finding 2.1: neither `b86d437` nor `7f6bf2f` is the confirmed live SHA until the public hostname is traced in Vercel. Regenerate the comparison below against that confirmed SHA. A web deployment is not the Android build installed on a phone.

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

The operations document and the GitHub Production deployment list disagree. `docs/DEPLOYMENT.md` also says `autoAssignCustomDomains=false`, so a Production-environment deployment can exist without the public alias moving. Which SHA the public host serves is **requires Clayton/Vercel dashboard verification**.

## Vercel Git bindings

**Requires Clayton/Vercel dashboard verification** for both the communicator project and the PM project. GitHub shows Vercel created Preview deployments for this branch and Production deployment records for `main`. That shows an integration exists. It does not show the project's production branch setting or the alias assignment.

PM production SHA: **requires Clayton/Vercel dashboard verification.** See [evidence/production-pm.md](evidence/production-pm.md).

## Communicator `b86d437..main`

Fifteen commits, 59 files, +5704/−272. If the public alias is still `b86d437`, all of the following are unreleased. If the alias already follows the 19 August Production deployment of `7f6bf2f`, they are already on that deployment and the document is stale. Review them either way before any merge.

| Theme                              | Commits                                                                                | What changed                                                                                                                                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Production operator docs           | `bd3ab19`, `1b7a16d`                                                                   | `docs/DEPLOYMENT.md` and related docs, including the recorded production SHA and a narrower reminder-delivery gate                                                                                                       |
| Gmail history sync                 | `ad82794`, `c15f214`, `1b6e1cd`, `432be88`, `439b4f2`, `efc0dcc`, `2f151a7`, `56afc36` | Skip missing messages, explicit history cursor reseed, persistence error classes, safe diagnostics, transaction timing, fewer round trips, batched excerpt persistence. Application code in `packages/db` and `apps/web` |
| Handoff and Gmail review ids       | `99494ab`                                                                              | Review source ids aligned with handoff                                                                                                                                                                                   |
| Failed recipient delivery recovery | `c6a5a07`, `7575a01`                                                                   | Owner recovery on web and Android, including return-to-owner UI                                                                                                                                                          |
| Android release cut                | `7f6bf2f`                                                                              | `0.9.4-rc1` version fields in `apps/android/app/build.gradle.kts`                                                                                                                                                        |

These are application and documentation changes on `main`, not changes from PR #1. PR #1's own diff against `main` is `docs/rocket-core/**` plus `.prettierignore` from the earlier commit.

## Deployment triggers, as documented

Push to communicator `main` is documented to build and promote with no inspection gate (`docs/DEPLOYMENT.md`, `README.md`). GitHub branch protection on `main` is off. Root `vercel.json` is `{}`. CI (`.github/workflows/ci.yml`) tests and does not deploy. External cron-job.org jobs are separate and are not created by a git push.
