# 5. AI versus conventional software

**Proposed split, constrained by verified communicator AI law.** Core does not get a freer model than the communicator already allows. Where this proposal would loosen that law, it is called out and blocked until a decision.

## Rule

The model interprets language, ranks unstructured text, and drafts wording a person will read. Software retrieves records, calculates dates and money, validates schemas, checks permission, advances workflow state, schedules wakes, and performs writes. A model output is never a business record until software validates it and, where the effect is a write, a person has approved that payload.

This matches the communicator AI constitution: AI extracts operational meaning and recommends; deterministic rules own follow-up, event notification, retention, and every state transition after an approval (`docs/AI_CONSTITUTION.md` § What AI does here).

## Matrix

| Work                                                                | Who does it                                                                                 | Why                                                                                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Turn an utterance into structured proposals, or into zero proposals | AI, through the existing communicator interpretation capability in stages 1–3               | Already the shared interpretation job (`packages/ai`; `docs/AI_CONSTITUTION.md` § Interpretation). Zero proposals stay a successful result                     |
| Decide that a proposal is a Task                                    | Software, after an affirmative accept on the communicator capability                        | "AI proposes. The Owner decides." (`docs/PROJECT_CONSTITUTION.md` § Owner authority)                                                                           |
| Choose the responsible party                                        | The person. Software records the selection                                                  | AI must not answer the responsibility question (`docs/AI_CONSTITUTION.md` § AI must never)                                                                     |
| Build lookup hints from fields the interpreter marked as present    | Software                                                                                    | Hints are data. The model does not get a second chance to invent an address                                                                                    |
| Match an address, email, or unit to a property                      | PM software, deterministic (`docs/pm-context-integration.md` § Scope: "No AI or inference") | Fuzzy matching is a product change inside PM, not a Core prompt                                                                                                |
| Decide a candidate may auto-link                                    | Software, using PM's published policy plus the Core grant                                   | Confidence words from a model are not a match reason                                                                                                           |
| Load property, tenancy, or maintenance rows for an answer           | Software, via read capabilities                                                             | Retrieval is a query with organization scope                                                                                                                   |
| Summarize those retrieved rows for the screen                       | AI, optional, after the rows are in hand                                                    | The summary cites the retrieved ids. It is not stored as a new fact unless the person confirms it as memory                                                    |
| Compute a due date, a reminder morning, or a workflow wake time     | Software                                                                                    | AI must not invent deadlines or reminder times (`docs/AI_CONSTITUTION.md` § AI must never; `docs/ARCHITECTURE.md` reminder section)                            |
| Validate input against the capability schema                        | Software                                                                                    | Invalid model JSON is quarantined, not repaired by invention (`docs/AI_CONSTITUTION.md` § AI must show its work)                                               |
| Check grants, risk, and idempotency                                 | Software                                                                                    | Permission is not a judgement call                                                                                                                             |
| Create the maintenance row                                          | PM software, after Core has a confirmation and PM has authorized the credential             | The model never holds the PM write credential                                                                                                                  |
| Send email or a reminder                                            | The app's existing transport, behind its own flags                                          | Reminder and event engines are not AI-controlled (`docs/AI_CONSTITUTION.md` § What AI may do)                                                                  |
| Classify a PM inbox thread inside the dashboard                     | PM's own responder, unchanged                                                               | Out of Core's first three stages. PM jobs are documented to avoid calling the model from the job processor (`docs/agent-job-framework.md`)                     |
| Draft a procedure from a confirmed case                             | AI drafts. A person confirms before it becomes a `procedure` memory record                  | Drafts are `draft` risk                                                                                                                                        |
| Rank a small set of already retrieved memory notes                  | AI may order them. Software decides the candidate set                                       | The set is filtered by scope, kind, entity, and validation state first                                                                                         |
| Learn from silence, dwell time, or an unedited suggestion           | Nobody                                                                                      | Measurement is not learning, and the absence of a correction is not approval (`docs/PROJECT_CONSTITUTION.md` principles; `docs/AI_CONSTITUTION.md` § Learning) |

## Where the model is allowed to run

- Inside the communicator interpretation capability, under its current policy: context-free first pass, no PM workspace context, no prior tasks, no personalization (`docs/AI_CONSTITUTION.md` § Interpretation).
- Inside Core, only for jobs that do not create or mutate business rows: a spoken summary of rows software already fetched, and a draft memory record in state `proposed`.

The Core model call sits outside any database transaction, the same structural rule as communicator interpretation (`docs/ARCHITECTURE.md` on the interpretation service; `packages/db/README.md`).

## Where the model is refused

- Injecting organizational knowledge, case history, or preferences into the first-pass interpretation prompt. That is personalization, which is deferred (`docs/AI_CONSTITUTION.md` § Learning). Doing it in Core under another name is the same breach.
- Creating a `MaintenanceRequest`, a `Task`, a reminder, or a recipient assignment from model JSON without the approved-write confirmation step.
- Filling a missing address, tenancy, trade, or urgency with a guess. Missing stays missing. PM maintenance create already requires a real active tenancy (`lib/maintenance/maintenance.service.ts`); Core does not soften that.
- Reading `senderPhone` as a property match. PM ignores it (`docs/pm-context-integration.md` § Unsupported signals).
- Calling Buildium, sending mail, or dispatching a vendor.

## Provider independence

**Verified split.** Communicator documentation names OpenAI for extraction and transcription (`docs/ARCHITECTURE.md` § System shape). The PM dashboard README names Google Gemini (`clayton-web/rocket-pm-dashboard/README.md`). The older private dashboard README names OpenAI (`clayton-web/rocket-pm-dashboard-app/README.md`). Those are different codebases.

**Proposed.** Core's `ai` module takes a narrow interface: structured in, schema-validated JSON out, prompt version recorded on the command or the draft memory row. Stages 1–3 prefer to call the communicator interpretation capability rather than add a third provider integration. A summary call, if built, uses one configured provider and records the model name and prompt version the way the AI constitution already requires (`docs/AI_CONSTITUTION.md` § Cost and safety controls).

## PM inbox agents are not Core

PM's `BackgroundJob` / `AgentRun` framework is an in-app queue for Gmail sync and briefings. `agent.triage` and `agent.draft.generate` are blocked. `AGENT_AUTOMATION_ENABLED` defaults off (`docs/agent-job-framework.md`). Core does not absorb that queue. If a later stage wants "draft a reply" it registers a PM capability at `draft` risk, and PM keeps the mailbox.

## Conflict

A useful Core will want the model to see the linked property when interpreting "the sink is leaking again". Current AI law forbids putting BC property-management context into the first pass (`docs/AI_CONSTITUTION.md` § Interpretation). The compatible design is:

1. First pass stays context-free and produces proposals and explicit missing fields.
2. Software resolves entities.
3. The person confirms the link and the proposal.
4. A later, separately approved "second pass" could re-interpret with confirmed context. That second pass does not exist and is not part of stages 1–3.

Shipping step 4 requires an AI constitution amendment. This review does not make that amendment.
