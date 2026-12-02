# 7. Initial application capability contracts

§8. ADR-004. Identifiers below are working names, not a frozen standard (§8).

**Treatment:** foundational contract only now, except the registry module itself, which is implement now once code is authorized.

## Envelope

```text
operation: string
version: integer
idempotencyKey: required on writes, omitted on reads
organizationId: taken from the credential, never from the model
actorId: the human or service Core authenticated
input: object validated against the capability schema
```

Status values returned to the workflow are the §19 list: proposed, awaiting approval, scheduled, executing, completed, partially completed, failed, cancelled, execution status unknown.

Unknown execution status is not retried if the operation is not idempotent.

AI output is untrusted input (§31). The adapter validates it before the call.

## Stage 1 entries

| Id                               | App          | Read or write           | Risk               | Approval                           | Idempotency                                                            | Backing evidence                                  | Treatment    |
| -------------------------------- | ------------ | ----------------------- | ------------------ | ---------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------- | ------------ |
| `communicator.capture.interpret` | communicator | write of proposals only | prepare            | none for the proposal; no Task yet | communicator `(organizationId, idempotencyKey)` on `InterpretationRun` | `POST /api/v1/manual-captures`                    | Contract now |
| `communicator.suggestion.accept` | communicator | write                   | approved execution | confirm payload hash               | accept transaction is the existing atomic approve                      | `docs/ARCHITECTURE.md` § Responsibility selection | Contract now |
| `pm.property.find`               | pm-dashboard | read                    | observe            | none                               | not applicable                                                         | `POST /api/integrations/v1/context/resolve`       | Contract now |

`pm.property.find` request fields are only the hints the PM document allows. No message body. `senderPhone` may be sent only if Core then honors `unsupportedSignals` and does not match on it.

## Reserved, not implemented

| Id                           | When                                                           | Treatment                |
| ---------------------------- | -------------------------------------------------------------- | ------------------------ |
| `pm.maintenance.list`        | Stage 2, new read scope. v1 context has no maintenance payload | Defer                    |
| `pm.tenancy.get`             | Stage 2 if questions need more than the context payload        | Defer                    |
| `maintenance.request.create` | Stage 3, ADR-010                                               | Contract now, code defer |
| `inspection.report.get`      | After an inspection API exists                                 | Defer                    |
| `email.message.send`         | Not in the first three stages                                  | Defer                    |

## Errors

Auth failures from PM stay generic `401` (`docs/pm-context-integration.md`). Core shows "PM authorization failed" and does not retry with another credential. Validation failures are `failed`, not unknown. Timeouts are `execution status unknown`.
