# ADR-021 — AI cost and observability contract

| Field    | Value                                                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                                                                                                                               |
| Status   | Documentation contract required by ruling 4.7. Emitter authorized for metadata-only Core execution telemetry in the isolated test environment (AM-3). Production emitter not authorized. |
| Approval | Record the fields. Do not build a dashboard or a logger that stores prompts.                                                                                                             |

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

## AM-3 — Status amendment (WP-RC-A′; director ruling t184u R2)

An emitter is authorized for metadata-only Core execution telemetry, limited to the fields listed in this record and the usage fields in ADR-020 AM-2, in the isolated test environment, under an authorized work package. For WP-RC-A′ the isolated test environment is an adequately isolated executing sandbox with a disposable local database and synthetic fixtures (director ruling t184u R5).

A production emitter is not authorized. It needs a production activation decision (EDD-21). The "Forbidden by default" list is unchanged. No dashboard. Measurement classes are those defined in ADR-020 AM-2; a cost estimate in this record's field list means a Calculated or Estimated value as defined there, never a provider-confirmed charge.
