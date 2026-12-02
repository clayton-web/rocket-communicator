# 11. Workflow execution and failure recovery

§18 and §19.

**Treatment:** the state list and retry rules are foundational contract only now. A general template runner is defer. Stage 1 is one explicit workflow, not a designer.

## Stage 1 workflow

1. Receive the utterance.
2. Call `communicator.capture.interpret` outside any database transaction (same rule as `packages/db/README.md`: the model call finishes before the occurrence transaction).
3. If proposals are zero, stop successfully.
4. Build property hints from structured fields only.
5. Call `pm.property.find`.
6. If the match is ambiguous or empty, ask. Do not write (ADR-014).
7. Show the task proposal, the property, and any follow-up date.
8. On confirm, call `communicator.suggestion.accept`.
9. Store the task id and the entity link only after the communicator response includes them.
10. Record the command status.

## Failure rules

| Situation                         | Status                                   | Retry                                                             |
| --------------------------------- | ---------------------------------------- | ----------------------------------------------------------------- |
| User has not confirmed            | awaiting approval                        | Do not call the write                                             |
| Interpret returns zero            | completed                                | No                                                                |
| PM returns no property            | awaiting approval, unlinked path offered | Read may be repeated                                              |
| PM timeout                        | execution status unknown                 | Same idempotency key if the read is safe; do not guess a property |
| Accept timeout                    | execution status unknown                 | Replay the same accept key. Do not mint a new one                 |
| Accept success, link insert fails | partially completed                      | Repair the link. Do not accept again                              |
| Parameters edited after approval  | cancelled approval                       | New approval required                                             |

Never tell the user the task exists until the communicator response says so (§19).

Workflow rows, once persisted, must survive a process restart (§18). That is why state is a table and not a model transcript. The first code slice can keep this state in memory only inside tests. Production state waits for the stage 1 migration.

Compensation: task creation is not automatically reversed if the link insert fails. The user sees a task with a missing link and a repair action. Silent delete would be a second write.
