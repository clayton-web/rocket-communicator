# ADR-021 — AI cost and observability contract

| Field    | Value                                                                         |
| -------- | ----------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                    |
| Status   | Documentation contract required by ruling 4.7. Implementation not authorized. |
| Approval | Record the fields. Do not build a dashboard or a logger that stores prompts.  |

## Fields a future record may carry

- Correlation identifier
- Workflow identifier
- Capability identifier
- Organization scope and authorized user scope
- Model provider
- Model identifier
- AI invocation purpose
- Input token count, when the provider returns it
- Output token count, when the provider returns it
- Estimated inference cost
- Cost currency and pricing version
- Execution duration
- Cache usage
- Execution result
- Error classification
- Retry count
- Whether the step was deterministic or AI-assisted

## Forbidden by default

Full prompts, tenant records, message bodies, and full conversation content. A debug capture of that material needs its own authorization and a retention rule.

## Not in Phase 0

No dashboard, no billing product, no production emitter. The contract is also the measurement shape Rocket Dev may use later for opportunity analysis ([ROCKET-DEV.md](../ROCKET-DEV.md)).
