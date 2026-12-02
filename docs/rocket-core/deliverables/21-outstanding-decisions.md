# 21. Outstanding decisions requiring approval

The Phase 0 rulings are recorded in [PHASE0_RULINGS.md](../PHASE0_RULINGS.md) and the [decision matrix](../adr/ADR-DECISION-MATRIX.md). Items that still need Clayton or the director are in [OPEN-DECISIONS.md](../OPEN-DECISIONS.md). The §49 write-up below is the pre-ruling analysis. Where it conflicts with a ruling, the ruling wins.

Format required by master document §49. Full records are under [decisions/](../decisions/).

## Must be decided before any Core code

### ADR-001 — Where the first code lives

**Decision.** Approve a logical module in this repository with no production routes, or require a separate service first.

**Why it matters.** It decides whether Phase 0 is a package or a new platform.

**Options.** (1) Separate service now. (2) Module now, extract later. (3) Logic inside `apps/web` handlers.

**Benefits and disadvantages.** (1) Strong isolation, extra hosting, and a second deploy to secure. (2) Matches §5, stays extractable, and still rides the communicator repository until routes exist. (3) Fastest and permanently embedded, which §5 forbids.

**Cost.** (2) has no new vendor bill. (1) adds a service. (3) is cheap and expensive to undo.

**Complexity.** (2) is the smallest reviewable slice.

**Personal functionality.** None until routes exist.

**Commercial scalability.** (2) does not block a later split.

**Security and maintainability.** (2) is safe only with ADR-015. (3) is not maintainable as Core.

**Recommended.** Option 2.

**Reversible.** Yes, until routes and migrations ship.

**When.** Now.

### ADR-015 — Protect communicator `main`

**Decision.** Turn on branch protection and required reviews, or record a different written release rule.

**Why it matters.** `main` is documented to build and promote with no inspection gate, and GitHub protection is off (finding 5).

**Options.** (1) Protect `main`. (2) Discipline only. (3) Move production to another branch.

**Benefits and disadvantages.** (1) matches §32. (2) is the control that already failed. (3) is easy to desync from Vercel.

**Cost.** No license cost. Owner time in GitHub settings.

**Complexity.** Low.

**Personal functionality.** Stops accidental production changes. Does not change the running app by itself.

**Commercial scalability.** Required before more than one person or agent merges.

**Security.** This is the production boundary.

**Recommended.** Option 1.

**Reversible.** Yes.

**When.** Now, before any Core route or migration. This pull request does not do it.

### ADR-006 — Memory and the first interpretation pass

**Decision.** Keep communicator interpretation context-free, and let Core use confirmed case state after that pass.

**Why it matters.** §15 wants retrieval. AI law forbids history in the first pass (`docs/AI_CONSTITUTION.md`).

**Options.** (1) Inject memory now. (2) Context-free first pass, software context after. (3) No memory at all.

**Benefits and disadvantages.** (1) needs a constitution amendment and can leak PM context into proposals. (2) meets stage 1 and keeps the law. (3) fails §11's multi-turn example.

**Cost.** (2) avoids extra model tokens.

**Complexity.** (2) is smaller than a prompt redesign.

**Personal functionality.** Clarifying questions instead of a guessed property.

**Commercial scalability.** (2) keeps tenant data out of the first prompt.

**Security.** (1) is the prompt-injection and privacy risk §31 describes.

**Recommended.** Option 2.

**Reversible.** Yes.

**When.** Now.

### ADR-014 — Confirm entities before writes

**Decision.** Require a confirmation before a write uses a resolved property, even if PM marks one candidate eligible.

**Why it matters.** §10 forbids a silent choice before a write.

**Options.** (1) Auto-link. (2) Confirm before write. (3) Ask even when the user passed an id.

**Benefits and disadvantages.** (1) is faster and wrong when two units match. (2) is one tap. (3) adds friction without safety.

**Cost.** No model cost.

**Complexity.** Low.

**Personal.** One confirmation on the stage 1 path.

**Commercial.** Same rule for staff.

**Security.** Stops a matcher from authorizing a write.

**Recommended.** Option 2.

**Reversible.** Yes.

**When.** Now.

## Must be decided before stage 1 persistence, can wait for the pure module

### ADR-002 — Tasks stay in the communicator

**Recommended.** Core stores the task id. It does not create a second task table. **Reversible** before a migration. **When.** Before stage 1 writes. Options and rationale: [ADR-002](../decisions/ADR-002-task-system-of-record.md).

### ADR-012 — Commercial PWA identity

**Recommended.** New online shell later. Inspection and the PM dashboard stay applications. **Reversible** before UI work. **When.** Before a second client. The Android demonstration does not need it. Details: [ADR-012](../decisions/ADR-012-shared-api-without-parity.md).

### ADR-013 — Organization column from the first migration

**Recommended.** Yes. **Reversible** only before production data. **When.** With the first schema, not with the pure module.

## Can be deferred

| ID      | Decision                                                                    | Recommended                            | When                                           |
| ------- | --------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------- |
| ADR-003 | PM dashboard is the property and maintenance owner for the demonstration    | Yes                                    | Before live reads. Low controversy             |
| ADR-004 | Code-defined registry                                                       | Yes                                    | Can be assumed for the pure module             |
| ADR-005 | Entity ref, not a copied property                                           | Yes                                    | With the first schema                          |
| ADR-007 | Hybrid memory, nothing automatic except working context until an allow-list | Yes                                    | Before any memory writer                       |
| ADR-008 | Cap at approved execution                                                   | Yes                                    | Before the first write                         |
| ADR-009 | Do not enable reminder delivery; do not share reminder tables               | Yes                                    | Before any reminder send, which is not stage 1 |
| ADR-010 | New PM maintenance command                                                  | Yes                                    | Stage 3 only                                   |
| ADR-011 | Rename the PM stub                                                          | Yes                                    | Phase 0 PM pull request                        |
| ADR-016 | Separate PM credential for Core                                             | Yes                                    | Before a live read                             |
| ADR-017 | Confirm the production PM Git repository                                    | Do not call production until confirmed | Before any production PM call                  |

Impacts shared by the deferred rows: they do not add a vendor bill, they avoid a second database, and they keep personal capture working. Reversing them after data is written is harder than reversing them now. None of them should be reopened after approval unless new evidence contradicts them (§49).
