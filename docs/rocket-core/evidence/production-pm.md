# Production PM evidence

D6. Repository identity is not conclusive.

## Verified from repositories and GitHub metadata

| Fact                                                                                                                                                                             | Evidence                                                                                                                                                                 | Limit                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Public `rocket-pm-dashboard` at `886ddbd8ac12d53fccd247a6289bec8559f685a7` contains `Property`, `Tenancy`, `MaintenanceRequest`, and `POST /api/integrations/v1/context/resolve` | Clone of `main` and `docs/pm-context-integration.md`                                                                                                                     | Code on GitHub is not the running process                         |
| That repo's GitHub homepage field is `https://rocket-pm-dashboard-app.vercel.app`                                                                                                | GitHub repository object, read 2026-11-28                                                                                                                                | A homepage URL is not a Git binding                               |
| `vercel.json` cron hits `/dashboard/api/internal/jobs/process` daily                                                                                                             | `vercel.json` in that clone                                                                                                                                              | Does not prove which project deploys the file                     |
| Rocket Logic rewrites `/dashboard/*` to `https://rocket-pm-dashboard-app.vercel.app`                                                                                             | `clayton-web/rocketlogic` `docs/deployment-ownership.md` and `vercel.json` at `76c188b`                                                                                  | The rewrite target is a hostname, not a commit                    |
| Private `rocket-pm-dashboard-app` `754c5d831b453bba29236022de9fa3f5f77c90bf` is one commit from 4 May 2026 and has no `Property` model                                           | GitHub API read                                                                                                                                                          | Role unknown. Not assumed obsolete. Not modified                  |
| Public repo secret scan                                                                                                                                                          | No committed `.env`. `.env.example` only. `pmctx_` strings in tests and docs are format examples, not a live token. No cloud access-key prefix found in a content search | Not a full secret audit. Deployment artefacts were not downloaded |

## Outstanding — requires Clayton or the Vercel dashboard

- Which Vercel project is production PM
- Which Git repository and branch that project builds
- The deployed production commit SHA
- The production domain that real users hit, as opposed to a deployment URL
- Environment variables, including whether a context credential exists
- Which database that deployment uses
- Confirmation the private May 2026 repository is unused, stale, or still connected somewhere

No live PM read was performed.
