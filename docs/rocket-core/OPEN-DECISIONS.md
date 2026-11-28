# Open decisions

Rulings already issued are not reopened. Phase 0A is accepted. Option 1's direction is approved. Applying it is not authorized.

| Item                                                                         | Who                                                    | Why it is still open                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| Public hostname's deployment id and Git SHA, communicator and PM             | Clayton, [checklist](VERCEL-VERIFICATION-CHECKLIST.md) | Neither documented SHA is definitive until the domain is traced |
| Apply Phase 0C after that baseline                                           | Clayton, explicit authorization                        | Direction is approved. The procedure is a template with blanks  |
| Regenerate production-to-main diff from the confirmed live SHA               | Next docs pass after Clayton's table                   | `b86d437..main` may be the wrong range                          |
| Which Android build is on the phone                                          | Clayton                                                | A Vercel SHA does not say                                       |
| Eight deferred commercial branding and distribution decisions                | Later                                                  | ADR-012. They do not block Phase 0 or the MVP                   |
| Extra provisions removed from ADR-012                                        | Director, if they should be decided                    | Listed in the Phase 0A-review completion report. Not approved   |
| In-process accept versus HTTP                                                | Director only if ADR-019's recommendation is rejected  | Evaluation is recorded                                          |
| Implement the CI proposal                                                    | Clayton, after 0C is verified                          | Proposal is written. Implementation is not authorized           |
| Emergency bypass list                                                        | Clayton, at Phase 0E                                   | Depends on the protection UI actually offered                   |
| Private May 2026 PM repo role                                                | Clayton                                                | Not assumed obsolete                                            |
| PM security review in [evidence/production-pm.md](evidence/production-pm.md) | Before any production PM access                        | Preliminary scan is not an audit                                |
| Authorize the pure module, the merge, and Stage 1                            | Clayton, at the stated gates                           | Not authorized                                                  |
