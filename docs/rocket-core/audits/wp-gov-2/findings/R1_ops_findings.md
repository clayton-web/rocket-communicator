# WP-GOV-2 Phase C, audit round 1, role 3: Operational efficiency and AI context optimization

Auditor: independent ops reviewer (fresh context). Date: 2026-12-04 (America/Vancouver, UTC-7).
Inputs read (only these): `director/t1u_director_acceptance_verbatim.md`; `phase-a/open_questions.md` (context only); `phase-a/token_baseline.md`, `gen.py`, `source_inventory.md`; the six masters, `WP-S1-0_RECONCILIATION.md`, `token_after.md`, `measure_after.py` in `phase-b/`; and, in the clone at `a499b13` (left unmodified): `docs/rocket-core/README.md`, `OPEN-DECISIONS.md`, `docs/ENGINEERING_WORKFLOW.md`, `docs/REVIEW_CHECKLIST.md`. I also ran tokenizer counts and structure greps over the before-set repo files named in `token_baseline.md`. I did not read any transcript extract, `evidence_bundle.md` (I checked its byte size only), `raw-text/`, other auditors' work or `phase-c/` outside `ops/`.
Scope disclosure: one `grep` over `phase-b/*.md` printed four lines of `phase-b/README.md` by accident. They were audit-input path listings. I did not use them.
Re-measurement script: `phase-c/ops/verify_tokens.py`. It is independent of `gen.py` and `measure_after.py`, and imports neither. It uses cl100k_base on full text with `disallowed_special=()`.

## Verified measurements

| Figure                                                                       |                 Claimed |                                        Re-measured | Status                                                           |
| ---------------------------------------------------------------------------- | ----------------------: | -------------------------------------------------: | ---------------------------------------------------------------- |
| All 95 repo Markdown files                                                   |                 300,405 |                                            300,405 | Reproduced                                                       |
| Set 2 (active ops), repo part, 41 files                                      |                  73,388 |                                             73,388 | Reproduced                                                       |
| Set 3 (per-task), repo part, 10 files                                        |                  38,750 |                                             38,750 | Reproduced                                                       |
| Set 4 (handover), repo part, 60 files (41 + 19 active deliverables)          |                  83,440 |                                             83,440 | Reproduced                                                       |
| Transcript-only parts of sets 2, 3 and 4                                     | 17,062 / 6,821 / 25,736 |                                    not re-measured | **Unverified.** `raw-text/` is outside my scope                  |
| Six masters                                                                  |                  13,304 | 13,304 (884 / 1,925 / 4,759 / 1,408 / 3,699 / 629) | Reproduced                                                       |
| After 2a / 2b                                                                |         40,679 / 77,962 |                                    40,679 / 77,962 | Arithmetic reproduced; composition challenged (OPS-R1-001, -002) |
| After 3a / 3b                                                                |         17,822 / 30,063 |                                    17,822 / 30,063 | Arithmetic reproduced; comparability challenged                  |
| After 4a / 4b                                                                |         40,679 / 50,869 |                                    40,679 / 50,869 | Arithmetic reproduced                                            |
| `open_questions.md` (cited by the masters, in no after-set)                  |              none given |                                              2,399 | New                                                              |
| `PHASE0C-DEPLOYMENT-CONTAINMENT.md` (in before set 2, missing from after 2b) |              none given |                                              5,983 | New                                                              |

The tokenizer is applied consistently, and the archive is kept out of every reduction claim, so the t1u §6 prohibition on comparing the whole archive with only the new documents is respected. `token_after.md` also correctly disclaims Grok billing and context-window equivalence.

### Bounded comparison (my recomputation)

| Measure            |  Before |      After, masters-sufficient ("operating set") |                                                                                                 After, comparable (same retained sources still loaded) |
| ------------------ | ------: | -----------------------------------------------: | -----------------------------------------------------------------------------------------------------------------------------------------------------: |
| Active operational |  90,450 |                                  40,679 (−55.0%) | 83,945 (−7.2%) with PHASE0C restored; 86,344 (−4.5%) with `open_questions.md`; 101,007 (+11.7%) if the transcript-only verbatim still has to be loaded |
| Typical per-task   |  45,571 | 17,822 (−60.9%) for the permission decision only |                      30,063 (−34.0%) with 3b; 35,352 (−22.4%) with the same retained ruling files; 44,724 (−1.9%) adding MASTER_ARCHITECTURE as before |
| Fresh handover     | 109,176 |                                  40,679 (−62.7%) |                                                                              50,869 (−53.4%) with 4b; 43,078 (−60.5%) with 4a plus `open_questions.md` |

The operating-set reductions are real only if a coordinator can act on the masters without opening the sources behind them. The handover reduction holds up best. The active-operational reduction depends almost entirely on that assumption.

## Findings

### OPS-R1-001 — HIGH — Headline reductions are conditional, but are presented as comparable active context

- **Affected:** `token_after.md` rows 2a, 3a and 4a; t1u §6 ("percentage reduction in comparable active context").
- **Evidence:**
  - Before sets 2 and 3 contain the binding source records: 21 ADRs, ruling files, MASTER_ARCHITECTURE and 15 or 6 transcript rulings.
  - After sets 2a and 3a drop all of them.
  - `DECISION_REGISTER` header: "It holds no decision text of its own. The operative wording stays in the cited source." GOVERNANCE §1 rule 1 says a Tier 5 master that contradicts Tier 1–4 "is wrong". So the masters disclaim being the operative text, while 2a/3a treat them as a full substitute for it.
  - 2a (−55.0%) is the first row in the table. The like-for-like row 2b (−13.8%) is second, and it is overstated too (OPS-R1-002).
  - 3a covers only "is this action permitted?". A routine implementation task also needs ARCHITECTURE_GUIDE and the Stage 1 scope docs, which is 3b (−34.0%).
- **Operational consequence:** The director acceptance package could report a 55–63% cut where the comparable cut, with sources still loaded, is between −7% and +12% for active operational context and −2% to −34% per task. The director would be accepting the model on a figure that depends on an untested assumption (that the masters are sufficient).
- **Correction:**
  - Report two labelled columns: "operating set, masters sufficient" and "comparable, sources retained".
  - Make the comparable figure the headline, or state the condition next to every operating-set figure.
  - Report 3b, not 3a, as "typical per-task".
  - Make the operating-set claim depend on the Phase E fresh-coordinator test passing with the operating set only.

### OPS-R1-002 — MEDIUM — Set 2b leaves out a before-set file while claiming "same standalone records"

- **Affected:** `token_after.md` 2b composition; `measure_after.py` `ONDEMAND`.
- **Evidence:** Diffing set membership (`verify_tokens.py`) shows that before set 2 has three repo files that 2b lacks:
  - `OPEN-DECISIONS.md` (677) and `rocket-core/README.md` (2,070). Both are proposed for retirement or replacement.
  - `PHASE0C-DEPLOYMENT-CONTAINMENT.md` (5,983). No master or reconciliation note proposes retiring it, and no master references it.
  - `rocket-core/README.md` is to remain as a short index (Q-20), so some of its size stays. 2b also leaves out `open_questions.md` (2,399), which the masters depend on (OPS-R1-004).
- **Operational consequence:** The comparable reduction is −4.5% to −7.2%, not −13.8%.
- **Correction:** Add PHASE0C, or explicitly propose and justify its retirement. Add the README index at its proposed size and any operative open-questions file. Re-run the measurement.

### OPS-R1-003 — MEDIUM — The before transcript figures can't be checked from the active docs, and "carried by the masters" is unproven

- **Affected:** `token_baseline.md` transcript columns; the 2b composition note ("transcript rulings now carried by the masters, verbatim in evidence_bundle").
- **Evidence:**
  - Sets 2, 3 and 4 include 17,062, 6,821 and 25,736 transcript tokens. I could not re-verify them within this audit's scope.
  - After implementation, the verbatim text lives only in `evidence_bundle.md`: 575,268 bytes, off-repository and not proposed as an active file.
  - The masters paraphrase those rulings at Tier 5 and do not reproduce them.
- **Operational consequence:**
  - The before baseline rests partly on numbers this audit cannot reproduce.
  - The after measure assigns the transcript-ruling content zero tokens. Yet the authority model still requires checking the binding wording whenever there is doubt.
- **Correction:**
  - Have the decision-preservation auditor (or the Phase E reviewer) independently re-count the transcript part.
  - State in `token_after.md` that the binding wording for those rulings is outside the active set, and give its size.
  - Note that RCA#797 and RCA#813 will come back as repo verbatim files through WP-S1-0 and must be added to 2b when they do.

### OPS-R1-004 — HIGH — The masters depend on `open_questions.md`, but it is in no active or handover set, and the index is incomplete

- **Affected:** All masters (29 `[PENDING-DIRECTOR Q-n]` markers: GOVERNANCE 13, DECISION_REGISTER 9, ARCHITECTURE_GUIDE 2, ACTIVE_DEVELOPMENT_PLAN 2, PROJECT_STATE 1, plus one generic marker); DECISION_REGISTER §7; handover sets 4a and 4b.
- **Evidence:**
  - GOVERNANCE header: "`[PENDING-DIRECTOR Q-n]` marks open questions (see `open_questions.md`)". That file is a Phase A working file, and no master lists it as a repo file.
  - DECISION_REGISTER §7 lists only "Q-1 to Q-18", but Q-19, Q-20 and Q-21 exist.
  - Several markers sit on start-gate conditions: Q-10 (DEV-D4, WP-S1-1 gate #3) and Q-14 (the WP-S1-0 ownership split, next step 3 in ACTIVE_DEVELOPMENT_PLAN §5).
- **Operational consequence:** A fresh coordinator given only the active docs can't find out what Q-10 or Q-14 asks, what the options are, or whether it has been answered. So it can't tell whether a gate is met or what the next step depends on. Handover completeness fails on exactly the items that block Stage 1.
- **Correction:**
  - Inline a one-line statement of each open question (question, blocking yes/no, who decides) into DECISION_REGISTER §7, roughly 600–900 tokens. Include Q-19 to Q-21.
  - When a ruling arrives, delete the row and replace the marker with the ruling reference.
  - Do not depend on an off-repo working file.

### OPS-R1-005 — HIGH — 193 `RCA#n` citations can't be resolved from the repository

- **Affected:** All masters (RCA citations: DECISION_REGISTER 80, GOVERNANCE 58, ARCHITECTURE_GUIDE 20, ACTIVE_DEVELOPMENT_PLAN 17, PRODUCT_ROADMAP 14, PROJECT_STATE 4); GOVERNANCE §1 Tier 2 ("transcript-only rulings (`evidence_bundle.md`)").
- **Evidence:**
  - `RCA#n` is a position in a chat transcript.
  - The only location the masters give for the verbatim text is `evidence_bundle.md`: 575 KB, at `/workspace/wp-gov-2-audit/phase-a/`, not in the repo, and not in any proposed active set.
  - DECISION_REGISTER §3 maps the main rulings to dates. Many cited positions have no row there, for example RCA#792 (Deliverable B, cited for the S1G gates and the WP order) and RCA#127 sub-sections.
- **Operational consequence:**
  - A fresh coordinator, or a future auditor, can't check a master's paraphrase against the binding text, which GOVERNANCE §1 rule 1 depends on.
  - The fallback, loading the whole bundle, costs more than the entire before set.
  - If the bundle is never committed, every RCA citation in the repo points to nothing.
- **Correction:**
  - Make the historical-preservation plan name a durable, in-repo (or otherwise owner-designated) home for the verbatim records, split per ruling so they can be loaded one at a time.
  - Make DECISION_REGISTER the complete RCA# resolver: every cited position gets one row (date, short title, verbatim-file path). That costs roughly 1–1.5k tokens and replaces whole-bundle loading.

### OPS-R1-006 — HIGH — The maintenance model is recursive and cannot run under current governance

- **Affected:** GOVERNANCE §6 ("Every change to a master is a docs-only change under row 3/6"); the PROJECT_STATE and ACTIVE_DEVELOPMENT_PLAN triggers (merge, deployment, gate result); matrix rows 3 and 7.
- **Evidence:**
  - Row 3 needs an owner authorization per WP, a coordinator GO and (today) FRESH-15.
  - Getting the change into main is row 7: a separate owner merge authorization, one attempt, and GOV-M9 before and after.
  - A merge is itself a PROJECT_STATE trigger. So every merge triggers a docs PR, whose merge triggers another update.
  - The merge SHA can't be written inside the PR that creates it. As a result, PROJECT_STATE "Current main" can never be accurate on main.
- **Operational consequence:** Either PROJECT_STATE goes stale straight away, which defeats the handover purpose, or every merge doubles the governed-merge workload. The cost lands right where t1u wants development to speed up.
- **Correction:** Do not invent a governance relaxation. Escalate as one director question with options:
  - (a) PROJECT_STATE is kept outside the repo as a coordinator handover file, with the repo copy updated only when other docs change.
  - (b) State updates ride in the next authorized PR, and post-merge facts are recorded by reference to verification evidence instead of being restated.
  - (c) A docs-state-only change class goes through the PS process.

  Whatever is chosen, remove "merge" as a self-triggering event for in-repo state.

### OPS-R1-007 — HIGH — GOV-M1–M7 are binding but can't be applied from the active docs

- **Affected:** GOVERNANCE §3 row GOV-M1–M7 ("The defining text is in the coordinator's governance report `[PENDING-DIRECTOR Q-9]`"); §5 matrix.
- **Evidence:** No master states what M1–M7 require, and no matrix row cites them. The coordinator report is not in any active set.
- **Operational consequence:** Seven accepted governance controls can't be applied by a fresh coordinator, so they could be breached without anyone noticing. This is a handover failure for binding governance.
- **Correction:** This needs the director (Q-9). Until then, add a GOVERNANCE note that any operation in rows 3–14 must stop if a coordinator can't confirm M1–M7 compliance. That is a containment note, not a relaxation. When Q-9 is answered, add one line per control and map each to matrix rows.

### OPS-R1-008 — MEDIUM — The same current-state facts are copied into five places, including two "decision-only" documents

- **Affected:** PROJECT_STATE "Work and gates"; ACTIVE_DEVELOPMENT_PLAN §1, §2 and §3 state columns; DECISION_REGISTER §3 Status column; ARCHITECTURE_GUIDE §3 item 7. Also the GOVERNANCE §6 freshness column: ARCHITECTURE_GUIDE and DECISION_REGISTER are "changes only on a decision" or "every ruling".
- **Evidence:**
  - `d2c7f6d` and "closure pending" appear in PROJECT_STATE, ACTIVE_DEVELOPMENT_PLAN (twice), DECISION_REGISTER §3 and ARCHITECTURE_GUIDE §3.
  - The DEV-D4 state appears in both PROJECT_STATE and ACTIVE_DEVELOPMENT_PLAN §3.
  - The WP-GEN-1 state appears in four tables.
- **Operational consequence:** WP-GEN-1 closure alone forces edits to four or five documents, two of which supposedly change only on decisions. A missed edit leaves contradictory gate state, and a coordinator reading the wrong copy draws the wrong conclusion about a gate.
- **Correction:**
  - Keep only PROJECT_STATE for observed state.
  - In ACTIVE_DEVELOPMENT_PLAN, keep only sequencing, the conditions, and a pointer for each gate's current state.
  - Strip execution status ("merged as …", "closure pending") from ARCHITECTURE_GUIDE §3 and DECISION_REGISTER §3. Keep the ruling status (Active, Closed, Superseded) there.

### OPS-R1-009 — MEDIUM — Roles and escalation path are undefined

- **Affected:** GOVERNANCE §6 (roles "Documentation coordinator", "Execution coordinator", "Coordinator"); GOV-M10 and matrix row 13 ("escalate"); §1 rule 4.
- **Evidence:**
  - No master defines these roles, names who fills them, or says what happens to the documentation-coordinator role after WP-GOV-2 closes.
  - No master names the Architecture Director or says how, or in what form, an escalation is raised. A grep for director identity and escalation channel finds nothing beyond the word "escalate".
- **Operational consequence:** A fresh coordinator facing an incident (alias movement, a ruleset change) knows to stop but not whom to tell, or what evidence package to send. After WP-GOV-2, the documents owned by the "Documentation coordinator" have no owner and will go stale.
- **Correction:** Add a short roles block to GOVERNANCE, roughly 150 tokens, recording only what is already established:
  - The owner (Clayton) has final approval.
  - The Architecture Director, as named in the governing program, issues binding rulings.
  - Define the coordinator roles and name who maintains each master after WP-GOV-2.
  - Give a minimum escalation content: what happened, evidence, state preserved, actions not taken.

  If the role holders are not established, raise it as a question rather than assuming.

### OPS-R1-010 — MEDIUM — No operable preflight checklist, and the incident-response identifiers are not referenced

- **Affected:** GOVERNANCE FRESH-15, GOV-M9, CC-PIN, PMC-A1, REC-E1–E5; matrix rows 7–14; `PHASE0C-DEPLOYMENT-CONTAINMENT.md`, which no master references.
- **Evidence:**
  - FRESH-15 says to "recheck candidate, base, workflow, authorization and containment", but no master lists the concrete read-only checks. Those would be: both ruleset IDs and the bypass lists, the alias target deployment ID, Auto-assign off, the PMC-A1 workflow state, the main SHA, and the four check conclusions.
  - The Vercel project IDs, public hostnames and serving deployment IDs for the communicator and PM projects appear in PHASE0C §4.1. Only the communicator deployment ID appears in PROJECT_STATE.
- **Operational consequence:**
  - Every governed operation means rebuilding the preflight from scattered rows. That is slow, inconsistent and easy to get incomplete, which matters most since FRESH-15 applies to everything today.
  - The "unexpected production alias movement" and PM scenarios need identifiers that the active set doesn't contain or point to.
- **Correction:**
  - Add one compact preflight checklist to GOVERNANCE (about 250 tokens), compiled only from existing controls, with no new requirements.
  - Add a pointer from GOVERNANCE §4 and PROJECT_STATE to PHASE0C §4.1 for the identifiers, or carry the identifiers in PROJECT_STATE with their verification labels.

### OPS-R1-011 — MEDIUM — The Current column has no explicit rule for digest mismatches or evidence discrepancies

- **Affected:** GOVERNANCE §5 matrix (t1u §8 scenarios: "file digest mismatch", "non-material evidence discrepancy").
- **Evidence:**
  - Digest mismatch appears only inside proposal PS-3, which is not in force.
  - The only current rule is "stop on any discrepancy", buried in the FRESH-15 row.
  - No master defines materiality, or how a non-material discrepancy is recorded and allowed to proceed.
- **Operational consequence:** Two of the twelve t1u-mandated scenarios can't be settled by quoting a matrix row. A fresh coordinator will either over-stop or improvise.
- **Correction:** Add a matrix row 15 (discrepancy) whose Current column states the existing rule, "stop on any discrepancy, report", with its source. If a materiality threshold is wanted, raise it as a director question or PS item. Do not define one in the master.

### OPS-R1-012 — LOW — PROJECT_STATE needs a structural limit on growth

- **Affected:** PROJECT_STATE; GOVERNANCE §6 PROJECT_STATE row.
- **Evidence:**
  - "Overwritten in place … never a log" is the right rule, and the file is lean at 629 tokens.
  - However, it already carries a closed item (Phase 0G "Closed") and a static strategic fact (specialized agents, which belongs to PRODUCT_ROADMAP §4).
  - It also carries WP-GOV-2's own progress row.
  - Nothing sets a size budget or removes closed items.
- **Operational consequence:** Closed rows build up over time, and PROJECT_STATE slowly turns into the activity log t1u §9 prohibits.
- **Correction:** Add these rules to §6:
  - Only open or active items, plus the single most recent closure for each workstream.
  - Closed items move to DECISION_REGISTER or evidence when the next snapshot is taken.
  - Soft cap of about 800 tokens.
  - No strategic facts in PROJECT_STATE.

### OPS-R1-013 — LOW — Duplicate text and drafting scaffolding to remove on adoption

- **Affected:** GOVERNANCE §5: each PS-n proposal appears both in the matrix "Proposed" cells and in the PS list. All masters: DRAFT banners, 15 `t1u` citations, and WP-GOV-2 workstream and progress rows (ACTIVE_DEVELOPMENT_PLAN §1 and §5.2, PROJECT_STATE).
- **Evidence:** GOVERNANCE is 4,759 tokens, 36% of the masters. The PS text is stated twice. `t1u` is a directive specific to this work package.
- **Operational consequence:** This adds a few hundred tokens of per-task load. After the director rules, stale "Proposed" columns will compete with the Current column.
- **Correction:** Define an adoption step:
  - Collapse each matrix row to a single rule once its PS-n is ruled.
  - Move PS narratives into DECISION_REGISTER as decided items.
  - Remove the DRAFT banners and WP-GOV-2 self-references.
  - Cite rulings, not t1u, wherever a ruling exists.

### OPS-R1-014 — LOW — Communicator process docs take up 62% of the per-task load

- **Affected:** Sets 3a and 3b; `ENGINEERING_WORKFLOW.md` (4,193) and `REVIEW_CHECKLIST.md` (6,833); Q-18.
- **Evidence:**
  - Together they are 11,026 of the 17,822 tokens in 3a.
  - Neither mentions Rocket Core (grep count 0).
  - Large sections apply only conditionally: reminder and notification work, the Owner experience, and the D165 harness mechanics.
- **Operational consequence:** Most of the "lean" per-task context is generic communicator procedure loaded whole.
- **Correction:**
  - Keep both binding, since Rocket Core code lives in this repo.
  - In ACTIVE_DEVELOPMENT_PLAN or GOVERNANCE, give section-level loading guidance, for example: ENGINEERING_WORKFLOW "Verification and honest reporting" always, and D165 only for docs changes; REVIEW_CHECKLIST at PR review, with conditional sections loaded only when in scope.
  - Measure that as the typical per-task figure.

### OPS-R1-015 — LOW — ACTIVE_DEVELOPMENT_PLAN §4 gives the wrong gate for WP-S1-0

- **Affected:** ACTIVE_DEVELOPMENT_PLAN §4 (WP-S1-0 "Depends on: Gate above").
- **Evidence:** The "gate above" is the WP-S1-1 functional start gate (§3), and WP-S1-0 is condition 2 of that gate. WP-S1-0's real prerequisites are in §2 step 7: WP-GEN-1 closure, WP-GOV-2 reconciliation (Q-14) and owner authorization.
- **Operational consequence:** This is circular dependency wording that could mislead a fresh coordinator about what unblocks WP-S1-0.
- **Correction:** Replace it with "§2 step 7 (WP-GEN-1 verified and closed; Q-14 reconciliation; separate owner authorization)".

### OPS-R1-016 — INFORMATIONAL — What is working

- The six masters total 13,304 tokens. PROJECT_STATE (629) and ACTIVE_DEVELOPMENT_PLAN (1,408) are genuinely lean.
- The GOVERNANCE matrix with Current/Proposed columns lets a reader find the binding rule for most action classes without looking elsewhere.
- Updates are event-driven, with no scheduled rewrites.
- PROJECT_STATE is explicitly not a log, and it has V/R/U labels and a freshness re-verification rule.
- The archive is preserved and kept out of every reduction claim. The tokenizer is used consistently, and the billing disclaimer is present.
- The repo-side measurements reproduce exactly.

No critical findings. Nothing here proposes weakening an existing control. OPS-R1-006, -007, -009 and -011 need director input rather than drafting fixes.
