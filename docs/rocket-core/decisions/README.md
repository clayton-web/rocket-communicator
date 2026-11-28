# Architectural decision log

Rulings are in [PHASE0_RULINGS.md](../PHASE0_RULINGS.md). The status here is the Phase 0 ruling, not communicator product law. The owner remains the authority for merges and implementation.

The matrix is [adr/ADR-DECISION-MATRIX.md](../adr/ADR-DECISION-MATRIX.md).

| ID                                                              | Title                                             | Ruling status                                        |
| --------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| [ADR-001](ADR-001-logical-module-first.md)                      | Module-first Core                                 | D1 APPROVE, with conditions                          |
| [ADR-002](ADR-002-task-system-of-record.md)                     | Communicator remains the task system of record    | Approved in principle — subject to text verification |
| [ADR-003](ADR-003-pm-operational-records.md)                    | PM owns property, tenant, and maintenance records | Approved in principle — subject to text verification |
| [ADR-004](ADR-004-code-defined-registry.md)                     | Code-defined registry                             | Approved in principle — subject to text verification |
| [ADR-005](ADR-005-entity-references.md)                         | Entity references, not copied rows                | Approved in principle — subject to text verification |
| [ADR-006](ADR-006-memory-versus-context-free-interpretation.md) | Context-free first pass is an MVP strategy        | D3 MODIFY                                            |
| [ADR-007](ADR-007-hybrid-memory-capture.md)                     | Hybrid memory, temporary MVP limit                | Decision 5, with the nine-way distinction            |
| [ADR-012](ADR-012-shared-api-without-parity.md)                 | Communicator is the initial shell                 | Decision 3 limited ruling                            |
| [ADR-008](ADR-008-autonomy-ceiling.md)                          | Stages 1–3 stop at approved execution             | Approved in principle — subject to text verification |
| [ADR-009](ADR-009-reminder-reuse.md)                            | Record follow-ups; do not deliver                 | D8 APPROVE; batch text not unconditional             |
| [ADR-010](ADR-010-maintenance-command.md)                       | New maintenance command                           | Approved in principle — subject to text verification |
| [ADR-011](ADR-011-naming-conflict.md)                           | PM stub is not this platform                      | Approved in principle — subject to text verification |
| [ADR-013](ADR-013-organization-scope.md)                        | Organization scope on first rows                  | Approved in principle — subject to text verification |
| [ADR-014](ADR-014-no-silent-entity-commit.md)                   | Verify every property write                       | D4 MODIFY                                            |
| [ADR-015](ADR-015-production-branch-protection.md)              | Contain deployment before merge or CI repair      | D2 MODIFY; D9 conditions                             |
| [ADR-016](ADR-016-pm-credential-identity.md)                    | Separate PM credential                            | Approved in principle — subject to text verification |
| [ADR-017](ADR-017-production-pm-repo.md)                        | Verify production PM before any live read         | D6 APPROVE                                           |
| [ADR-018](ADR-018-timezone.md)                                  | Configurable IANA timezone                        | D5 MODIFY                                            |
| [ADR-019](ADR-019-service-authentication.md)                    | Service credential is not user authority          | D7 APPROVE WITH CONDITIONS                           |
| [ADR-020](ADR-020-core-schema.md)                               | Separate schema; tables deferred                  | Direction approved; implementation deferred          |
| [ADR-021](ADR-021-ai-telemetry.md)                              | Telemetry field contract                          | Documented; not implemented                          |
