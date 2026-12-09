# Context, Lifecycle and Documentation Budgets (Level 2)

> **Level 2.** Load to edit the Rocket Core docs, change a loading rule, or close a WP. Phase G draft (t7u efficiency directive, verbatim at `rulings/WP_GOV_2_EFFICIENCY_DIRECTIVE_VERBATIM.md` and `director/t7u_efficiency_directive_verbatim.md`; t5u EDD-02, EDD-28). Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). This is a reference file, not a new master.

## 1. One rule, one home

Every binding rule has exactly one authoritative home:

| Rule family                                        | Home                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| Development authorization (rows 1–12)              | GOVERNANCE_AND_SECURITY §4                                            |
| Runtime authorization (rows 13–18) and BX controls | `BROWSER_CONTROLS`                                                    |
| Standing-control text                              | `AUTHORIZATION_PROCEDURES` §1                                         |
| Containment and risks                              | `CONTAINMENT_AND_RISKS`                                               |
| Architecture constraints                           | ARCHITECTURE_GUIDE §2                                                 |
| Decisions                                          | the source ruling, ADR or D-number, indexed by DECISION_REGISTER      |
| Templates                                          | `TEMPLATES`                                                           |
| Strategic direction (not effective policy)         | DECISION_REGISTER §2d                                                 |
| Business-runtime instruction index                 | CORE_INSTRUCTION_CATALOG (`packages/rocket-core/src/instructions.ts`) |

- **Other copies are pointers.** A copy anywhere else is a one-line pointer summary marked as such, or a citation.
- **Changing a rule:** edit its home, then grep for its ID and update any pointer summary in the same change.
- **Coordinator prompts and WP briefs** cite IDs and do not restate rules. A brief that restates a rule differently is a discrepancy (row 12).
- **Rationale and evidence** are never placed in Level 1. They go in DECISION_REGISTER (one line) or Level 3.

## 2. Lifecycle classes (expiry and closure)

| Class       | Meaning                                               | Ends when                                      | On closure                                         |
| ----------- | ----------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------- |
| Permanent   | Architecture and law (ADRs, MASTER, communicator law) | Only by an explicit ruling or amendment        | Superseded within scope; source kept               |
| Standing    | Governance controls (GOV-M/A, BASE, …)                | A ruling replaces it                           | The register records the replacement               |
| Temporary   | Containment (CC-_, PMC-_, PREVIEW) and interim stops  | Its named lift or activation decision (EDD-21) | Removed from Level 1; history in Level 3           |
| WP-specific | Restrictions of one WP (file scope, push limits)      | WP closure (transition summary)                | Deleted from Levels 1 and 2 in the closing change  |
| Superseded  | Replaced within a stated scope                        | —                                              | Level 3 only; the register points to the successor |
| Deferred    | Accepted, triggered later (H1–H7, GOV-M11, PM-REL)    | Its trigger occurs                             | Promoted to standing at the trigger                |
| Historical  | Closed WPs, earlier phases, audit evidence            | —                                              | Level 3; never edited                              |

**Applied this pass:**

- WP-GEN-1 restrictions, DEV-D4, the closed-phase gates and the WP-S1-0 / WP-S1-1 hold details left Level 1. The hold states live in PROJECT_STATE and the limits in CONTAINMENT_AND_RISKS until those WPs close.
- Runtime rows 13–18 left Level 1. They are inactive until a runtime WP is authorized, and Level 1 keeps a pointer and the no-authorization rule.

## 3. Context and document budgets (optimization targets, not acceptance limits)

These are optimization targets rather than arbitrary acceptance limits (t7u §3). Correctness, authorization, security and traceability outrank a token target.

| Item                                      | Budget (t7u §3 wording)                                | Check                            |
| ----------------------------------------- | ------------------------------------------------------ | -------------------------------- |
| Always-loaded context (Level 1)           | 3,000–5,000 tokens                                     | Doc-consistency check (§4)       |
| PROJECT_STATE                             | ≤ 600                                                  | Same                             |
| Any Level 2 file                          | ≤ 4,000 (DECISION_REGISTER ≤ 7,000)                    | Same                             |
| Typical total routine development context | 10,000–15,000 tokens                                   | Measured per release of the docs |
| Active operating documentation            | 25,000–35,000 tokens                                   | Same                             |
| Realistic fresh coordinator handover      | 25,000–40,000 tokens                                   | Same                             |
| Routine work-package transition summary   | 1,500–3,000 tokens, excluding task-specific references | Template §3                      |
| Routine progress reports                  | 300–700 tokens where appropriate                       | Template §2                      |

**Anti-bloat rules:**

- New text replaces old text; nothing is appended "for history" (history is Level 3).
- Decided OPEN_ITEMS rows are deleted.
- A file over budget is split by trigger, not trimmed of binding content.
- No new permanent master.
- Over budget with no safe cut: report it and keep correctness (correctness, authorization, security and traceability outrank budgets).
- Retrieval-frequency signals never change a rule's status; binding, security and emergency rules are never demoted automatically (EDD-36).

## 4. Deterministic verification candidates (proposed; none is a prerequisite for functional work)

| Check               | What it verifies                                                                                                    | Basis                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Hash                | Each verbatim file's sha256 matches the recorded hash                                                               | `RCA_CITATION_MAP`, `director/` |
| File scope          | `git diff --name-only base..head` ⊆ WP file scope; row 5 paths flagged                                              | WP authorization §1             |
| Repo state          | `git ls-remote` main and `production` match PROJECT_STATE, and BASE before each push                                | BASE                            |
| Test result         | The four required checks SUCCESS on the head (`gh pr checks`)                                                       | GOV-A1                          |
| Authorization scope | Push, correction and rerun counts are within the declared limits                                                    | Row 4                           |
| Evidence collection | SHAs, digests, run IDs and Preview IDs are collected into the progress or transition report                         | EVIDENCE                        |
| Doc consistency     | Every control ID kept; no dangling § or row references; Level 1 and file budgets; the decisions harness stays green | §1, §3; D165                    |

A prototype of the hash, ID, reference and budget checks ran off-repo in Phase G (`phase-g/tools-proposed/check_docs.py`).

## 5. Maintenance

| Document                                                             | Maintainer                                                        | Update when                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PROJECT_STATE                                                        | Document maintainer (OD-10)                                       | A material transition, through a human-accepted ordinary commit. Prior versions stay in Git history. `47-current-state-verification.md` is never edited. The former `audits/wp-gov-2/PHASE_F_PROJECT_STATE.md` was removed from the active tree; its base blob SHA is in DECISION_REGISTER §9. Coordinator output is a draft (EDD-36) |
| GOVERNANCE_AND_SECURITY, ARCHITECTURE_GUIDE, ACTIVE_DEVELOPMENT_PLAN | Coordinator. Director accepts; owner approves governance and risk | A ruling, an accepted proposal, a WP transition                                                                                                                                                                                                                                                                                       |
| DECISION_REGISTER, OPEN_ITEMS                                        | Document maintainer (OD-10)                                       | A ruling or answer (record it; delete the open row)                                                                                                                                                                                                                                                                                   |
| `reference/`, `strategy/`                                            | Document maintainer (OD-10)                                       | The cited source changes. Level 3 is never edited after it lands (formatted once on add, originals hashed off-repo; EDD-38)                                                                                                                                                                                                           |
