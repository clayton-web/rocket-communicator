# 4. Proposed service and module boundaries

ADR-001. **Treatment:** the boundary rules are implement now; extra processes are defer.

## Package, when code is authorized

`packages/rocket-core` (name can change; the boundary cannot):

| Module         | May do                                                                                                           | Must not do                                       | Treatment                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| `domain`       | Autonomy checks, entity-confirmation rules, idempotency comparison, workflow transitions, local-date eligibility | I/O, model calls, import `@aicaa/db` or PM Prisma | Implement now                                                 |
| `registry`     | Export the code-defined capability list                                                                          | Runtime plugin install                            | Implement now                                                 |
| `conversation` | Turn and case types                                                                                              | Store raw Gmail or SMS bodies                     | Foundational contract only now                                |
| `memory`       | Record types and validation states                                                                               | Feed the communicator first-pass prompt (ADR-006) | Foundational contract only now                                |
| `resolution`   | Order the §10 steps                                                                                              | Silent write on an ambiguous entity (ADR-014)     | Foundational contract only now                                |
| `workflow`     | State enum from §19                                                                                              | Hold state only inside a model context            | Foundational contract only now                                |
| `schedule`     | Schedule-intent rules                                                                                            | Send email or push                                | Foundational contract only now                                |
| `adapters`     | Call a capability                                                                                                | Contain business rules that belong in `domain`    | Defer the HTTP adapters until the first live read is approved |

`apps/web` may depend on the package only through a single adapter entry. The package must not depend on `apps/web`. That rule is what keeps the module extractable.

## Process boundary

One Node process is enough for Phase 0 and stages 1–3. A second deployable is justified later by the §5 list: security boundary, scale, independent release, reliability, or a different workload. The communicator's production-from-`main` behavior is a security and release reason to **withhold routes**, not by itself a reason to create a second platform in Phase 0.

PM jobs (`docs/agent-job-framework.md`) and communicator workers stay in their apps. Core does not absorb them.
