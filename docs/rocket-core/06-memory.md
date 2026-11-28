# 6. Memory capture, validation, and retrieval

**Proposed architecture. Behaviour that would change the communicator is blocked by current law until a decision says otherwise.**

## Verified baseline

The communicator already distinguishes durable workflow intelligence from temporary communication content (`docs/PROJECT_CONSTITUTION.md` § What Rocket is). It records learning evidence and keeps that evidence dormant: recording it must not change prompts, auto-assign, or personalize the first pass (`docs/PROJECT_CONSTITUTION.md` § Learning; `docs/AI_CONSTITUTION.md` § Learning). Raw message bodies are not what durable learning stores (`docs/PROJECT_CONSTITUTION.md` principle "Learn preferences, not conversations"). Manual capture text is not persisted on the server (`docs/DATA_RETENTION.md` § Manual Owner-authored capture).

PM already stores organizational text the dashboard's responder uses: `AiKnowledgeSource`, `AiResponderRule`, `AiStyleExample` (`clayton-web/rocket-pm-dashboard/prisma/schema.prisma`). Those rows are PM's. Email thread `contextLinks` are staff-attached pointers to PM records, not an automatic memory (`docs/email-thread-context-links.md`).

Core memory is a new store. It does not replace either of those.

## Six kinds

| Kind                     | What it is                                                                                     | Source of truth                                                               | Core record                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Personal preference      | How this person wants Core to behave: summary length, confirmation style, which shell they use | The person's explicit confirmation                                            | `MemoryRecord` kind `preference`                                                   |
| Organizational knowledge | House rules, BC process notes, approved examples                                               | The app that authored them. For PM operations, the PM `AiKnowledgeSource` row | `org_knowledge_ref` pointing at that id, plus a hash. The body stays in the app    |
| Operational procedure    | A versioned list of capability steps software can run                                          | Core, after a person confirms the procedure                                   | `MemoryRecord` kind `procedure`, body is the step list, not prose                  |
| Research                 | A dated note with sources, produced while looking something up                                 | Core, and only as research until promoted                                     | `MemoryRecord` kind `research`                                                     |
| Case history             | What a case did: confirmed entity links, commands, outcomes                                    | Core `Case` and `Command` rows                                                | Not a separate narrative. A `case_note` is optional and short, written by a person |
| Working context          | The open conversation: recent turns, unconfirmed candidates                                    | Core `Turn` and `EntityCandidate`                                             | Expires. Never promoted by age alone                                               |

## Capture

A memory row is created only by one of these events:

| Event                                                             | Resulting state                                                                       | Who      |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------- |
| The person says "remember this" and software extracts a candidate | `proposed`, then `confirmed` only after they accept the extracted text                | Person   |
| The person confirms an entity link or a command                   | The case history records that fact directly. This is not a preference                 | Software |
| The person saves a procedure from a finished case                 | `proposed` draft from the model, `confirmed` only on edit-and-accept of the step list | Person   |
| A read capability returns an org knowledge id the person pins     | `confirmed` reference, no body copy                                                   | Person   |
| A research summary is shown                                       | `proposed` until pinned, otherwise it dies with the conversation                      | Person   |

These events do not create memory:

- An unedited suggestion.
- Closing a conversation.
- A successful model call.
- Time spent on a screen.
- A PM audit row or a communicator audit row. Those stay in their apps. Core may store the request id, not the other app's audit payload.

This keeps the communicator rule that the absence of a correction is not approval (`docs/AI_CONSTITUTION.md` § Learning).

## Validation states

| State            | Meaning                                                 | Usable in retrieval for behaviour                                                       |
| ---------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `proposed`       | Draft. Shown as a draft                                 | No                                                                                      |
| `confirmed`      | A person accepted this text or this reference           | Yes, for display and for software filters. Not for the first-pass interpretation prompt |
| `rejected`       | A person refused it                                     | No, except to avoid re-proposing the same text                                          |
| `superseded`     | A newer confirmed record replaces it                    | No                                                                                      |
| `expired`        | Past `validUntil`, or the source hash no longer matches | No, until reconfirmed                                                                   |
| `source_missing` | The app id no longer resolves                           | No                                                                                      |

Organizational references store `sourceHash`. On read, if the app returns a different hash, software moves the ref to `expired` and shows that the house rule changed. The model does not decide the hash matches.

Research is never retrieved as a fact. A person may promote a research note into a preference or a procedure by a separate confirm action, which creates a new record and supersedes nothing automatically.

## Retrieval

Order of operations:

1. Software filters by `tenantScope`, actor, kind, validation state `confirmed`, and optional `EntityRef`.
2. Software drops expired rows and rows whose source app is not in the caller's grant.
3. Software applies a small limit.
4. Only if the caller asked for a wording, the model may order or summarize that already filtered list.
5. The response lists the memory ids used. The screen can show them.

Working context retrieval is the open conversation's turns and candidates, scoped to that session, and is not mixed into durable search.

**Blocked retrieval path.** Nothing in this strategy feeds memory into `communicator.capture.interpret`'s prompt. That path is context-free by AI law (`docs/AI_CONSTITUTION.md` § Interpretation). Approval item A6 is the request to keep it that way for the first three stages.

## Procedures are software

A confirmed procedure is data for the orchestrator: an ordered list of capability ids, which inputs are bound from the case, and which steps require confirmation. The orchestrator runs it. The model does not "follow the procedure" by choosing the next tool. If a step's input is missing, the step stops and asks. It does not fill the gap.

The first three stages do not need a procedure runner beyond the single hard-coded flows in [09-phased-plan.md](09-phased-plan.md). The table exists so those flows are not a one-off that later cannot be inspected.

## Case history and privacy

Case history stores:

- case id, scope, actor
- communicator task id, when one exists
- confirmed entity refs
- command ids, operation, status, external id
- short person-written notes

Case history does not store:

- Gmail or SMS bodies
- interpretation prompts
- recipient capability tokens
- PM integration tokens
- photos

That is the same minimization the communicator applies to learning (`docs/AI_CONSTITUTION.md`: never permanently learn raw bodies) and to excerpts (`docs/DATA_RETENTION.md`).

## Retention, proposed

| Record                               | Proposal                                                                                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Turn` raw structured payload        | Delete or reduce on a fixed timer after the case is closed, keeping the proposal ids and command ids                                                      |
| `proposed` memory never confirmed    | Delete with the conversation timer                                                                                                                        |
| `confirmed` preference and procedure | Kept until the person deletes or supersedes them                                                                                                          |
| `research`                           | `validUntil` required at creation. Default short. No silent extension                                                                                     |
| `org_knowledge_ref`                  | Kept while confirmed. Hash mismatch expires it                                                                                                            |
| Case and command rows                | Kept as the coordination record. They contain ids, not message bodies                                                                                     |
| Audit                                | Append-only, same operational class as communicator audit: not a training set (`docs/DATA_RETENTION.md` § Audit metadata; `docs/SECURITY_AND_PRIVACY.md`) |

Exact day counts are approval item A7. This review does not invent a number that would pretend to amend data-retention law.

## Conflict

The owner asked for foundational memory, including preferences and organizational knowledge that Core can use. The communicator currently forbids that knowledge from changing interpretation. The store can be built dormant, the way learning evidence is dormant today, and still satisfy the data-model part of the request. Using it to change what the model says is a later decision, not stage 1.
