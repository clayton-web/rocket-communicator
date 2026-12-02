# 16. Production deployment safeguards

§25 item 11, §32, §35. Finding 5 is verified in [47-current-state-verification.md](../47-current-state-verification.md).

**Treatment**

| Control                                                                     | Treatment                                                                                                                                           |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub branch protection and required review on communicator `main`         | Implement now, as an owner action. Not in this pull request                                                                                         |
| Feature branches and pull requests                                          | Already the working pattern. Keep                                                                                                                   |
| CI on pull requests                                                         | Verified: `.github/workflows/ci.yml` runs on `pull_request` and on `main` pushes. It tests. It does not deploy                                      |
| Do not register Core routes or migrations on `main` until protection exists | Implement now, as a merge rule                                                                                                                      |
| Preview deployments                                                         | Verified as the non-main path (`docs/DEPLOYMENT.md`). This pull request received a Vercel preview comment. Previews are not a production substitute |
| Dedicated Core staging database                                             | Defer until the stage 1 migration is authorized                                                                                                     |
| Production write flag defaulting off, exact string `true`                   | Foundational contract only now. Pattern exists for reminders (`apps/web/lib/reminders/process-config.ts`)                                           |
| Idempotency and unknown-status handling                                     | Foundational contract only now (deliverable 11)                                                                                                     |
| Enabling `ENABLE_REMINDER_DELIVERY` or owner-event flags                    | Defer. Documented off. Separate authorization (`docs/DEPLOYMENT.md`)                                                                                |
| Deploying this documentation                                                | A merge to `main` would still follow the communicator production path. Merge only with the owner's explicit authorization                           |

## Release rule until ADR-015 is done

Documentation pull requests are the only Rocket Core change allowed to be proposed. They still must not be merged by an agent. No `vercel deploy`, no migration, no flag change.

## Rollback

These documents have no runtime behavior. Reverting the merge removes the documents. It does not roll back a Vercel deployment by itself. If a merge to `main` builds a production deployment, rollback is the communicator's existing deployment rollback (`docs/DEPLOYMENT.md`), which does not unsend mail and does not undo migrations. This change contains neither.

## PM and inspection

Do not deploy Core, PM, or inspection into the `rocketlogic` Vercel project (`clayton-web/rocketlogic/docs/deployment-ownership.md`). PM production writes wait on ADR-010 and ADR-017.
