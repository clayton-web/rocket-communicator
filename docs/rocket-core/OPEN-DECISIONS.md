# Open decisions

Still needs Clayton or the architecture director. Rulings already issued are not reopened.

| Item                                                                | Who                                               | Why it is still open                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Accept or reject Phase 0C option 1 (`release` branch)               | Clayton, after director review of the proposal    | D2 says the mechanism must be proposed and reviewed. It is not applied                               |
| Which SHA the public communicator host serves                       | Clayton, Vercel dashboard                         | GitHub Production deployment `7f6bf2f` and `docs/DEPLOYMENT.md` `b86d437` disagree. Alias not proven |
| PM Vercel Git repository, branch, and deployed SHA                  | Clayton, Vercel dashboard                         | D6 list is incomplete. See [evidence/production-pm.md](evidence/production-pm.md)                    |
| Whether private `rocket-pm-dashboard-app` is unused                 | Clayton                                           | D6 forbids assuming it is obsolete                                                                   |
| Independent check of BC and IANA timezone rules against ICU 78.3    | Director or a later evidence note                 | D5: the ICU result is supplied evidence only                                                         |
| Commercial PWA shell is a new app, not Inspection                   | Optional confirmation                             | Inside ADR-012 batch. Not a separate ruling. Not a Stage 1 blocker                                   |
| In-process accept call versus HTTP for the first service credential | Director, if ADR-019's recommendation is rejected | D7 required the evaluation. ADR-019 recommends in-process with the same contract                     |
| Emergency bypass list for protected branches                        | Clayton, at Phase 0E                              | Cannot be written until the GitHub plan's controls are known                                         |
| Authorize Phase 0D CI repair                                        | Clayton, after 0C                                 | Explicitly not authorized by the documentation ruling                                                |
| Authorize Phase 0G module                                           | Clayton, after Phase 0 exit                       | Not authorized now                                                                                   |
| Merge PR #1                                                         | Clayton, only after the ten D9 conditions         | This pass does not merge                                                                             |
