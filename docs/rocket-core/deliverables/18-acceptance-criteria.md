# 18. Stage-specific acceptance criteria

Taken from master document §25–§28. **Treatment:** foundational contract only now. They become tests when the stage is built (deliverable 19).

## Phase 0

- Current state matches [47-current-state-verification.md](../47-current-state-verification.md).
- Core, interfaces, and applications are separated on paper and, after the code slice, by package imports.
- Production cannot receive Core routes through an unprotected `main`. Until ADR-015, the acceptance test is "no such routes exist."
- Capability contracts, ownership, permissions, and the decision log exist.
- Existing communicator and PM behavior is unchanged by this pull request.

## Stage 1

- A natural-language instruction can create a property-linked task.
- The stored property id is the PM id, confirmed by the PM response.
- Two plausible properties produce a question, not a write.
- A caller outside the organization cannot retrieve or attach the other organization's property.
- The task id in the reply is the id the communicator returned.
- Replaying the request does not create a second task.
- The next utterance in the conversation still knows the confirmed property.
- Existing capture, Messages Review, and PM inbox behavior still pass their current tests.

## Stage 2

- Answers cite record ids from read capabilities.
- A failed read does not call the model.
- No `MaintenanceRequest` insert occurs.
- Organization mismatch returns an authorization failure and no rows.

## Stage 3

- No PM insert without a confirmation whose hash matches.
- The same idempotency key returns the same maintenance id.
- A lost response reconciles to one row.
- A read credential cannot create.
- The public `POST /api/maintenance` behavior is unchanged.
- Partial failure is reported as partial. The user is not told the write succeeded.
