# 13. Native Android and commercial PWA integration

§22–§24. ADR-012.

**Treatment:** the shared API and the profile split are foundational contract only now. New Android gestures, a PWA shell, and screenshot pipelines are defer.

| Behavior                            | Personal Android                                                                                                         | Commercial PWA                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Text conversation with Core         | Stage 1 target, reusing the existing capture path                                                                        | Defer the shell                            |
| Voice                               | Planned in the communicator, not the stage 1 contract                                                                    | Where the browser supports it (§24). Defer |
| Gmail Review and Messages Review    | **Verified on device.** Messages Review is documented production-proven. Gmail Review flag is off (`docs/DEPLOYMENT.md`) | Not required                               |
| Share sheet, screenshots, documents | §23. Do not design the backend around a Samsung gesture. Protected screen capture is unproven                            | Upload instead of native capture (§24)     |
| Task list                           | May keep calling communicator task HTTP                                                                                  | Not required to clone that UI              |
| Approvals                           | Same confirm endpoint                                                                                                    | Same confirm endpoint                      |
| Notifications                       | Existing communicator notification engines stay off. Native push is defer                                                | Defer                                      |
| Offline drafts                      | Android manual-capture retry stays a communicator client behavior (`docs/ARCHITECTURE.md` capture-to-proposal section)   | Online in the first version                |

The inspection PWA remains an application. Field drafts stay in IndexedDB (`clayton-web/rocket-inspection-app/docs/current-architecture.md`). Core is not on that save path.

The communicator web companion is not the commercial PWA. Tests forbid a service worker (`apps/web/__tests__/p1-5-recipient-connectivity.test.tsx`).
