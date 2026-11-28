# 8. AI versus conventional software

§6 and §7. **Treatment:** the policy is foundational contract only now. No new model integration is implement now. Stages 1–3 call the communicator interpretation capability rather than adding a provider.

| Work                                                                           | Who                                                                                         | Treatment                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Interpret an utterance into proposals or an honest zero                        | Existing communicator interpretation. Context-free (ADR-006)                                | Contract now                                           |
| Choose a capability from the registry for a known intent such as "create task" | Software, after the interpretation returns structured fields                                | Implement now, as pure routing in the first code slice |
| Match a property                                                               | PM software, deterministic (`docs/pm-context-integration.md`: no AI)                        | Contract now                                           |
| Fuzzy or model-based entity resolution                                         | Only after exact, alias, context, and relationship steps fail (§10)                         | Defer                                                  |
| Compute dates, money, reminder mornings                                        | Software. Communicator already forbids model-invented deadlines (`docs/AI_CONSTITUTION.md`) | Contract now                                           |
| Check permission, hash, idempotency, organization                              | Software, outside the model (§16, §31)                                                      | Implement now, pure functions                          |
| Advance workflow state                                                         | Software. The model does not hold the state (§18)                                           | Contract now                                           |
| Summarize rows already retrieved                                               | Model, optional, stage 2                                                                    | Defer                                                  |
| Draft a message to a tenant or owner                                           | Model draft, level 1. Send is a different capability                                        | Defer                                                  |
| Turn a model sentence into permanent knowledge                                 | Forbidden unless the §13 policy allows it (ADR-007)                                         | Contract now                                           |
| Retrain the model from usage                                                   | Out of scope. §15                                                                           | Defer, permanently for this plan                       |
| Evaluate a deterministic reminder condition                                    | Software (§21)                                                                              | Contract now                                           |

Provider note, verified: communicator docs name OpenAI (`docs/ARCHITECTURE.md` § System shape). Public PM README names Gemini. The May 2026 private PM README names OpenAI. Core must not bind orchestration to either client (§7).

Cost controls for the first code slice: one interpretation per user turn, no second pass, no memory in the prompt, stop when the registry route is deterministic. That is the §7 order: routing and structured context before any model call.
