# Rocket Core architecture set

> Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). Rocket Core authority is named in [PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md) (authority model). The six operating masters are PROJECT_STATE, GOVERNANCE_AND_SECURITY, ARCHITECTURE_GUIDE, ACTIVE_DEVELOPMENT_PLAN, PRODUCT_ROADMAP and DECISION_REGISTER.

**Governing documents, in order:**

1. [MASTER_ARCHITECTURE.md](MASTER_ARCHITECTURE.md), issued 2026-11-28. Version-controlled source of truth (master document §39). Stored byte for byte. Do not reflow it.
2. [PHASE0_RULINGS.md](PHASE0_RULINGS.md), issued 2026-11-28. **APPROVED WITH MODIFICATIONS — PHASE 0 BASIS ONLY.** Stored byte for byte. Where a ruling modifies how the master document is applied during Phase 0, the ruling controls that application. It does not replace the master document and it does not authorize implementation, a merge of PR #1, or a production release.
3. [PHASE0A_REVIEW_RULINGS.md](PHASE0A_REVIEW_RULINGS.md), issued 2026-11-28. **PHASE 0A ACCEPTED.** Stored byte for byte. It authorizes baseline verification and containment planning. It does not authorize applying containment, a merge, or a deploy.
4. [PHASE0BCD_PREP_RULINGS.md](PHASE0BCD_PREP_RULINGS.md), issued 2026-11-28. Stored byte for byte. It authorized the isolated CI repair and the baseline documentation.
5. [PHASE0BCD_CONSOLIDATED_RULINGS.md](PHASE0BCD_CONSOLIDATED_RULINGS.md), issued 2026-11-28. **APPROVED WITH CONDITIONS. Governing for Phase 0B, 0C, and 0D.** Stored byte for byte. Where it differs from the preparation ruling, this document controls. It approves communicator containment for Clayton to execute after preflight, a separate PM procedure, and the PR #2 formatting follow-up. It does not authorize Cursor to apply containment, create `release`, merge either pull request, or deploy.

## Documentation operating model (WP-GOV-2)

- **Level 1, every task:** [PROJECT_STATE.md](PROJECT_STATE.md), [GOVERNANCE_AND_SECURITY.md](GOVERNANCE_AND_SECURITY.md), [ARCHITECTURE_GUIDE.md](ARCHITECTURE_GUIDE.md). Load triggers: GOVERNANCE_AND_SECURITY §0.
- **Level 2, by trigger:** [ACTIVE_DEVELOPMENT_PLAN.md](ACTIVE_DEVELOPMENT_PLAN.md), [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md), [DECISION_REGISTER.md](DECISION_REGISTER.md), [reference/](reference/), [strategy/](strategy/).
- **Level 3, on demand:** [rulings/](rulings/) verbatim files, MASTER_ARCHITECTURE, and this folder's other historical records. The transcript copies and the `audits/wp-gov-2/` set were removed from the active tree. Paths and base blob SHAs: DECISION_REGISTER §9.
- The governing documents below are unchanged.

## Phase status (historical)

Historical, as of 2026-11-28. Current state: [PROJECT_STATE.md](PROJECT_STATE.md).

| Phase                       | Status                                                      |
| --------------------------- | ----------------------------------------------------------- |
| 0A Documentation revision   | Accepted                                                    |
| 0B Production baseline      | API verification accepted; UI preflight outstanding         |
| 0C Communicator containment | Approved direction; owner execution after preflight         |
| 0C PM containment           | Approved direction; separate procedure and approval         |
| 0D CI repair                | Original blockers resolved; formatting follow-up authorized |
| 0E Final branch protection  | Pending containment and green CI                            |
| 0F Controlled integration   | Pending                                                     |
| 0G Pure Core module         | Closed (RCA#782)                                            |
| 0H PM stub rename           | Pending                                                     |
| 0I Exit gate                | Pending                                                     |

These other files record that application. They do not amend communicator product law in [PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md) or [DECISIONS.md](../DECISIONS.md).

No application code, migration, or deployment is authorized by this folder.

## How to read

| Marker                       | Meaning                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Verified                     | Read in a repository file, workflow, or GitHub branch-protection response on the commit named below.       |
| Documented operational state | Stated in a repository operations document. Not re-checked against the live Vercel dashboard in this pass. |
| Proposed                     | Target design. Not implemented.                                                                            |
| Unverified                   | Not opened, or not visible from the repository.                                                            |

Component treatments, from master document §48:

| Tag                            | Meaning                                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Implement now                  | Required in the first authorized code slice after the blocking decisions are approved. Not built in this pull request. |
| Foundational contract only now | The contract is written here. Runtime behavior waits.                                                                  |
| Defer                          | Not required for Phase 0 or the first three stages.                                                                    |

## Deliverables (master document §48)

Deliverables 07 and 09 remain active. The other deliverables were removed from the active tree. Each removed path and its blob SHA at base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f` is in DECISION_REGISTER §9.

| #   | Document                                                                           |
| --- | ---------------------------------------------------------------------------------- |
| 7   | [deliverables/07-capability-contracts.md](deliverables/07-capability-contracts.md) |
| 9   | [deliverables/09-memory.md](deliverables/09-memory.md)                             |

Current-state verification of the five findings in §47: [47-current-state-verification.md](47-current-state-verification.md).

Decision log: [decisions/README.md](decisions/README.md). Matrix: [adr/ADR-DECISION-MATRIX.md](adr/ADR-DECISION-MATRIX.md).

The Phase 0 plan file `deliverables/17-phased-plan.md` was removed from the active tree (DECISION_REGISTER §9). The phase table in this README is historical.

Still open: [reference/OPEN_ITEMS.md](reference/OPEN_ITEMS.md) ([OPEN-DECISIONS.md](OPEN-DECISIONS.md) redirects there).

Production baseline (0B, API verification accepted, UI preflight open): [PHASE0B-BASELINE.md](PHASE0B-BASELINE.md). Containment (0C, owner execution after preflight; PM procedure prepared): [PHASE0C-DEPLOYMENT-CONTAINMENT.md](PHASE0C-DEPLOYMENT-CONTAINMENT.md). Clayton's checklist is in that file. CI repair: a separate pull request. [ci/CI-REPAIR-PROPOSAL.md](ci/CI-REPAIR-PROPOSAL.md) is the earlier proposal.

Also: [ROCKET-DEV.md](ROCKET-DEV.md), [audits/REMINDER-TIMEZONE-AUDIT.md](audits/REMINDER-TIMEZONE-AUDIT.md), [evidence/production-pm.md](evidence/production-pm.md), [evidence/owner-person.md](evidence/owner-person.md), [ci/CI-REPAIR.md](ci/CI-REPAIR.md).

## Evidence baseline (historical)

| Repository                                    | Access                                                                      | Commit                                     |
| --------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| `clayton-web/rocket-communicator` (this repo) | Working tree                                                                | `7f6bf2f`                                  |
| `clayton-web/rocket-pm-dashboard`             | Public clone of `main`                                                      | `886ddbd8ac12d53fccd247a6289bec8559f685a7` |
| `clayton-web/rocketlogic`                     | Public clone of `main`                                                      | `76c188b6a0e26f694ad61ff82a0bb766220cf133` |
| `clayton-web/rocket-inspection-app`           | GitHub API read of `main`. Anonymous clone returned "repository not found". | `57de39e36495ef2d31489948af1f73f67bf71894` |
| `clayton-web/rocket-pm-dashboard-app`         | GitHub API read of `main`. Anonymous clone returned "repository not found". | `754c5d831b453bba29236022de9fa3f5f77c90bf` |

Reviewed 28 November 2026.
