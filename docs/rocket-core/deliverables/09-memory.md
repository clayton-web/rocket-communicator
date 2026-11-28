# 9. Memory capture, validation, and retrieval

§12–§15. ADR-006. ADR-007.

**Treatment:** category list and provenance fields are foundational contract only now. Automatic writers are defer. Working-context retention on the case is foundational contract only now and becomes a table only with stage 1 persistence.

## Categories

Personal, organizational, operational, research, case history, and working memory are logical kinds (§12). One table with a `kind` column is enough when persistence is authorized. They do not need six databases.

## Capture

| Input                                                                             | State                                                         | Treatment        |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------- |
| Open conversation: current entity candidates, pending approval, objective         | Working memory on the case. Required for §11                  | Contract now     |
| Low-risk user-stated preference, after the allow-list exists                      | Stored under the §13 policy                                   | Defer the writer |
| Org policy, money, legal rule, approval rule, conflict, data about another person | `proposed` until a person confirms                            | Contract now     |
| Model prose with no confirmation                                                  | Not stored as knowledge                                       | Contract now     |
| Raw email, SMS, or screenshot pixels                                              | Not stored as memory. Screenshot retention is minimized (§31) | Contract now     |

Until the allow-list is approved, the only automatic memory is the working context of the open case.

## Quality

Each durable row, when built, has source, created at, last verified at, owner, organization scope, user scope if personal, related entity ids, verification status, sensitivity, review date, and superseded-by (§14). Status values include verified fact, user-stated preference, organizational instruction, model interpretation, historical observation, unverified claim, research conclusion, and legal authority. A past argument is not a general legal rule (§14).

## Retrieval

1. Software filters by organization, user scope, kind, and entity.
2. Superseded and expired rows drop out.
3. A model may summarize that set if a later stage asks for wording.
4. The set is not inserted into `communicator.capture.interpret` (ADR-006).

Retrieval for Core's own next turn, after the first pass, is allowed by §15 and does not require changing the communicator prompt. That is the path stage 1 should use: "you were talking about Hammond" comes from the case's confirmed link, which is software state, not a prompt memory.

## Conflict

Communicator law still says first-pass interpretation is context-free and learning evidence is dormant. This contract does not amend that law. Using memory inside the communicator prompt is a later decision, classified as an architectural change (master document §41).
