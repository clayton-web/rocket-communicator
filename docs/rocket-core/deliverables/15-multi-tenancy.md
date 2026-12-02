# 15. Multi-tenancy strategy

§30. ADR-013.

**Treatment:** `organizationId` on every future Core row is foundational contract only now, and it is mandatory in the first migration when that migration is authorized. Separate databases per customer are defer. Role and property ACLs beyond "pass PM's scope through" are defer.

| Rule                                                                             | Stage 1 behavior                                                                                                          |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Every query includes the organization id from the session, not from model output | Required when tables exist                                                                                                |
| Personal preference rows also carry the user id                                  | Required when those rows exist                                                                                            |
| A personal row is not returned to another user in the same organization          | Required                                                                                                                  |
| Cross-organization access                                                        | No policy, no query                                                                                                       |
| PM data                                                                          | Core never queries PM tables. The PM credential is bound to one organization                                              |
| Caches and prompts                                                               | Built from one organization's retrieved rows                                                                              |
| Tests                                                                            | Two organizations in the pure-function and, later, database tests. A fixture from org A must not appear in org B's result |

The communicator is single-owner by product law (`docs/PROJECT_CONSTITUTION.md`). That is compatible with one organization id stored on each row. It is not a reason to omit the column.

Commercial staff roles already exist in PM (`OrganizationMembership`). Core does not reimplement them in stage 1. If a commercial user calls Core, their PM-visible properties are enforced by PM. Core's job is to not mix organizations in its own store.
