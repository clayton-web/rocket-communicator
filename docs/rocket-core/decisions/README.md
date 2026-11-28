# Architectural decision log

Status of every record in this directory: **Proposed**.

The governing document is [MASTER_ARCHITECTURE.md](../MASTER_ARCHITECTURE.md). These records are the decisions that document implies and that the repository evidence forces. None is an Approved communicator decision. The owner is the final authority (master document §37, §39).

| ID                                                              | Title                                                                      | When it must be decided       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------- |
| [ADR-001](ADR-001-logical-module-first.md)                      | Logical Core module before a separate service                              | Now, before any Core code     |
| [ADR-002](ADR-002-task-system-of-record.md)                     | Communicator remains the task system of record for stages 1–3              | Now                           |
| [ADR-003](ADR-003-pm-operational-records.md)                    | PM dashboard owns property, tenant, and maintenance records                | Now                           |
| [ADR-004](ADR-004-code-defined-registry.md)                     | Capability registry starts as code, not a marketplace                      | Now                           |
| [ADR-005](ADR-005-entity-references.md)                         | Entity links store authoritative ids, not copied business rows             | Now                           |
| [ADR-006](ADR-006-memory-versus-context-free-interpretation.md) | Core memory must not enter the communicator first-pass prompt yet          | Now                           |
| [ADR-007](ADR-007-hybrid-memory-capture.md)                     | Hybrid memory capture, with confirmation for consequential knowledge       | With stage 1 persistence      |
| [ADR-008](ADR-008-autonomy-ceiling.md)                          | Stages 1–3 stop at approved execution                                      | Now                           |
| [ADR-009](ADR-009-reminder-reuse.md)                            | Reuse reminder rules; do not enable delivery; do not share reminder tables | Before any reminder work      |
| [ADR-010](ADR-010-maintenance-command.md)                       | Maintenance creation needs a new scoped, idempotent command                | Before stage 3                |
| [ADR-011](ADR-011-naming-conflict.md)                           | The PM stub named Rocket Core is not this platform                         | Phase 0, separate PM change   |
| [ADR-012](ADR-012-shared-api-without-parity.md)                 | One Core API; commercial PWA is a new shell, not Inspection                | Before a second client        |
| [ADR-013](ADR-013-organization-scope.md)                        | Organization scope is on the first Core records                            | With the first schema         |
| [ADR-014](ADR-014-no-silent-entity-commit.md)                   | Ambiguous entities are not committed before a write                        | Now                           |
| [ADR-015](ADR-015-production-branch-protection.md)              | Protect production branches before Core routes or migrations               | Now, owner action             |
| [ADR-016](ADR-016-pm-credential-identity.md)                    | Core gets its own PM integration identity                                  | Before a live PM call         |
| [ADR-017](ADR-017-production-pm-repo.md)                        | Confirm which Git repository deploys production PM                         | Before any production PM call |

Presentation for the owner, in the §49 format, is [deliverable 21](../deliverables/21-outstanding-decisions.md).
