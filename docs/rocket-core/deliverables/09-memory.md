# 9. Memory capture, validation, and retrieval

> Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). The learning section below is strategic direction. It does not change the proposed contract that follows, and it is not effective learning policy.

§12–§15. ADR-006. ADR-007.

## Learning and knowledge governance (strategic direction)

Director formulation t247u Part E; owner ratification (DOC-1); not operational authorization. Authoritative register entry: DECISION_REGISTER §2d (EDD-46). D113, D155 and D184 remain binding. This standard does not activate learning or retention. The responsibilities below are logical, not subsystems or work packages. Self-maintenance, the Learning Decision Engine and meta-learning are in `strategy/OPTIMIZATION_STRATEGY.md`.

- **E1. Intelligent memory selection.** Retain by relevance, expected recurrence, reliability, uniqueness, lifespan, value, ownership, privacy, risk and retention limits. Working, episodic, semantic, procedural and strategic memory are logical categories, not separate databases. Discard or expire what is not worth keeping.
- **E2. Knowledge organization and governance.** Significant knowledge carries identity, classification, source and provenance, authority and verification, ownership and access, version and effective date, review and retention, and relationships. Distinguish verified facts, interpretations, observations, preferences, approved instructions, AI inferences and proposals. Lifecycle: capture, classify, validate, publish, apply, evaluate, maintain, retire. Prefer ordinary database relationships and metadata before graph or vector infrastructure.
- **E3. Feedback and consolidation.** Capture useful corrections, preferences, verified outcomes and relevant rationale. Distinguish temporary, case-specific and generally applicable learning. Consolidate rather than accumulate duplicates or conflicts. Repetition does not establish truth, authority or permission.
- **E4. Intelligent knowledge application.** Retrieve by relevance, jurisdiction, authority, verification, currency, context, permissions and supersession. Identify material uncertainty, conflict and missing information. Prefer deterministic retrieval and authority checks. Confidence follows evidence quality.
- **E5. Operational learning and evaluation.** Reuse authoritative task history, execution records, verification evidence and telemetry. Distinguish recorded completion, user acceptance, independently verified completion and real-world success. Evaluate accuracy, reliability, time, AI usage, expenditure, corrections, repeated research and deterministic-software use. Turn significant recurring failures and validated improvements into regression tests. Prefer existing scorecards and reporting.
- **E7. Learning cycle.** Authorized task, then capture, identify, classify, compare, consolidate or propose, test and authorize where required, publish, apply and measure. Routine low-risk learning may later be automated only inside applicable permissions. Significant knowledge, instruction, software, security and governance changes still require validation and authorization.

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
