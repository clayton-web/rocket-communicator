# WP-GOV-2 Phase D: changelog from phase-b

- **Baseline (Q-19 resolved).** The package is re-pinned to main `d2c7f6d`.
  - Verified read-only at 02:31–02:32 PT by `git ls-remote`, the GitHub commit API (tree `fc1706c`, parents `a499b13` and `b2fa852`, signature verified) and the check-runs API (4/4 SUCCESS, run 47303743904).
  - These agree with `WPGEN1_POST_MERGE_CLOSURE.md`. WP-GEN-1 is recorded as CLOSED, and closure evidence is in PROJECT_STATE.
  - The D4 bypass-list evidence is recorded. Director confirmation is still Q-10.
- **GOVERNANCE_AND_SECURITY.**
  - Communicator-law rank is taken out of the tiers and marked pending (Q-18, Q-23), with an interim stop rule.
  - New §1.1 roles and escalation.
  - Restored or added standing controls: DELEGATE, READ-ONLY-UI, PM-REL, WF-REVIEW, ENV-GUARD, EVIDENCE, HISTORY and RETRY-AFTER.
  - Interim stop note for GOV-M1–M7. GOV-A1 to A4 now carry their source clauses. H1–H7 added.
  - Full RISK1-R1–R8 and RISK2-R5–R8 tables.
  - Containment corrections.
  - New class D table with closure conditions.
  - Matrix split into rows 1a/1b, 7a/7b and 11a/11b. New rows 15 (discrepancy), 16 (credentials) and 17–20 (browser, not authorized).
  - PM classed as production.
  - New §5.1 preflight checklist.
  - PS-1 to PS-5 tightened and still proposals.
  - New §6 browser controls BX-1 to BX-9 (t3u §13).
  - §7 maintenance options (Q-25), PROJECT_STATE rules and loading guidance.
- **ARCHITECTURE_GUIDE.**
  - Class A principles are separated from class D Stage 1 restrictions.
  - The ADR-014 permanent check is restored, and MASTER §9 is stated correctly.
  - New §3 map of MASTER sections and their later narrowing, with a proposed precedence rule (Q-24).
  - The conflict between D-C and the communicator rule (D157) is flagged (Q-22).
  - Stale-passage list and the pending D-B delta. Deliverables are marked non-binding.
  - New §5 t3u architecture: one browser engine, the execution preference, task history, telemetry, reporting and memory categories. The relation to the communicator rule (D157) is escalated (Q-29).
- **PRODUCT_ROADMAP.**
  - The t3u seven-step sequence. Touchbase is REALTOR showing scheduling. The four workflows are demonstrated but are not agents.
  - Prior direction listed as under reconciliation (PSS).
  - Android ruling §11 is the exclusion list. External actions go to Q-30.
- **ACTIVE_DEVELOPMENT_PLAN.**
  - State removed and kept in PROJECT_STATE only.
  - WP-S1-0 limits added, and the gate wording fixed.
  - t3u: proposed five-bucket reclassification (§4), the first functional milestone (§5), and PROPOSED SEQUENCING SUPERSESSIONS PSS-1 to PSS-7 (§6, Q-28).
  - WP-S1-0 and WP-S1-1 stay held.
- **DECISION_REGISTER.**
  - Qualifiers extended: PR7ADM, OPA, DLB, P0A-Dec5 and PSS.
  - D157 recorded.
  - Ruling status only, with no execution state.
  - New rows for RCA#737, #759 and #792 and t3u.
  - Inferred t136u and t137u mapping labelled.
  - ADR-in-principle count corrected to nine, citing the verbatim RCA#86.
  - Classes realigned. New §6 t3u affected-decision index.
- **PROJECT_STATE.** Re-pinned. Closure evidence with V/R/I/U labels. Closed and strategic rows removed.
- **WP-S1-0_RECONCILIATION.** t3u hold added. Removing a file is marked as narrowing a ruled scope. Option B is recommended under t3u, as a proposal.
- **New files:** `OPEN_QUESTIONS.md` and `RCA_CITATION_MAP.md` (handover annexes), `CLARIFICATION_REQUEST.md`, `FINDINGS_DISPOSITIONS.md`, `token_after_revision.md`, `measure_after_revision.py`, `build_citation_map.py`, `update_matrix.py`, the revised `traceability_matrix.*` (159 rows, up from 118), `harness_result.txt` and `harness_baseline_d2c7f6d.txt`.
- **Unchanged:** `phase-a/`, `phase-b/`, `director/`, the clone (clean, at `a499b13`), `docs/DECISIONS.md` and the harness (SHA-256 unchanged).

## Coherence pass with `strategy/` (2026-12-04, about 02:50–03:00 PT)

The eight annexes were read. None was edited.

**Masters and package files changed:**

- ACTIVE_DEVELOPMENT_PLAN, PRODUCT_ROADMAP, ARCHITECTURE_GUIDE, GOVERNANCE_AND_SECURITY, DECISION_REGISTER, PROJECT_STATE
- OPEN_QUESTIONS, CLARIFICATION_REQUEST, WP-S1-0_RECONCILIATION, FINDINGS_DISPOSITIONS
- the traceability matrix, which now has 168 rows: 9 STRAT rows added via `coherence_matrix_fix.py`

**PSS renumbered to match `STAGE1_RECONCILIATION.md` §2.** PSS-n now equals S-n, for 14 items. The old-to-new map is in ACTIVE_DEVELOPMENT_PLAN §6, and nothing was dropped.

**Stage 1 buckets** in ACTIVE_DEVELOPMENT_PLAN §4 now match STAGE1_RECONCILIATION §1:

- WP-S1-3 is now Essential (reduced). It was Parallel.
- WP-S1-5 is now Parallel. It was Essential.
- WP-S1-0 is now Deferrable and re-scoped. It was Parallel.

**Facts folded in, with citations:**

- Grok Bot's browser is not shown to be callable, so Rocket must own an engine.
- Workflow evidence status: Touchbase is MISSING (OTD-04), and Ad evidence is in the RES chat.
- The provider shortlist is not a commitment.
- The recommended first slice is a proposal (OTD-06).
- The reassessed ESTIMATES are shown beside the provisional targets.

**Conflicts escalated** (ARCHITECTURE_GUIDE §5): ADR-021, D113, the 30-day scrub, the raw-input rule, Craigslist, BC MLS and Paragon.

**GOVERNANCE §6:** proposed tightening only. Nothing is relaxed.

**Questions:**

- No new Q ids were created; the OTD ids are indexed instead.
- Q-15 is resolved, and its remainder becomes OTD-04.
- OTD-20 is merged into Q-28. OTD-02 and OTD-07 are folded into Q-29, and OTD-16 to OTD-18 into Q-30.

**Checks:**

- Harness re-run in scratch: green, 459 items (equal to the baseline); 165 identical, 0 relocated, 0 changed.
- Tokens re-measured.
- The pre-pass copies are in `_pre_coherence_backup/`.

## Round-2 correction pass (after `../phase-c-r2/`; dispositions in FINDINGS_DISPOSITIONS "Round 2")

Backup of every changed file: `_pre_r2_backup/` (annexes in `_pre_r2_backup/strategy/`). Nothing put into force; no new D-number token; `docs/DECISIONS.md` untouched.

- **GOVERNANCE_AND_SECURITY.** Tier 1 and Tier 3 rows; communicator-law paragraph per the authority table (D158); GOV-M9, A5, A6, PMC-A1, PREVIEW, GO content; environment definitions (SH, Preview, PM); rows 1b, 2 (PM), 7a/7b, 8, 17–20, new 17s and 19r (proposed); §5.1 item 4, item 9 and the merge block (preflight, authorization must state, post-merge); PS-1 scope rows 2–5; PS-5 targets; §6 BX-1–BX-13 (BX-10 site policy and BX-11 console exclusion binding; BX-12 and BX-13 proposed); owner-Mac route as a conflict; §7 annex maintenance row and handover load set.
- **ARCHITECTURE_GUIDE.** Class A horizons; RCA#127 §2 approval quote; D-C and D-B clauses; R-D positive requirement; MASTER §27–§29 rows (PSS-15); Q-24 scope; exact RCA#813 §5 text; engine placement labelled a proposal; conflicts table extended (ADR-021, D113, D114/D115, D162, K2, ADR-020, RCA#127, ADR-014, environment, MASTER §27–§29).
- **ACTIVE_DEVELOPMENT_PLAN.** §4 route and table proposals marked (PSS-16, PSS-17, Q-29, Q-33); §5 environment, corrected first-slice evidence, P0–P10 table, critical path, single estimates table with t0, owner actions; §6 single PSS source with PSS-15–17, PSS-9 relaxation, communicator-law note (Q-37), ADR note; renumbering note removed; §7 next step corrected.
- **PRODUCT_ROADMAP.** §2 heading; estimates point to ADP §5; MASTER §27–§29 in prior direction; §3 evidence corrected; W1 example marked paraphrase.
- **DECISION_REGISTER.** ADR-021 status; PSS-1…17; §6 rows for t3u §7, §11, §13, §15, stop/report routes.
- **PROJECT_STATE.** Round 2 recorded; strategy rows removed; harness test-suite observation; 780 tokens.
- **OPEN_QUESTIONS / CLARIFICATION_REQUEST.** New Q-32 to Q-38; Q-5, Q-24, Q-28, Q-29, Q-30, Q-31 extended; OTD table with one-line recommendations; CR rewritten lean and marked "not sent before Phase E".
- **RCA_CITATION_MAP / build_citation_map.py.** Correct extract paths; t0u and t160u labelled; builder asserts paths and hashes; scans annexes.
- **Matrix.** `r2_matrix_fix.py` (idempotent): STRAT-PSS-1–7, 15–17, T3U-1, T3U-19, T1U-10; PSS back-references; class alignment; stale rows. 181 rows.
- **WP-S1-0_RECONCILIATION.** RCA#797 and RCA#813 verbatim files land in the first authorized docs PR.
- **strategy/ (factual and label fixes only).** FIRST_MILESTONE §1 evidence, fallback and slice 2 labels; STAGE1_RECONCILIATION sources, WP-S1-1/2 rows, D-C, S-9, S-11, qualifiers, pointer to ADP §6; MVA second-table claim; TTR AuditEvent and retention phrasing (D162, D113); BEA row 5 (proxies and owner-Mac not permitted); OTD-01, 03, 05, 06, 11, 15, 20; OPTIMIZATION_STRATEGY caveat on learning input (D113) and branch rule.
- **Harness and tokens.** `check_harness.sh` runs masters-only and full (annexes + CR + CHANGELOG + FINDINGS) modes; `measure_after_revision.py` adds H-a to H-h and both baselines.
- **Incident.** During this pass the DECISION_REGISTER and PROJECT_STATE edits were found reverted to their pre-pass content (cause not identified; no other file affected); both were re-applied and all edits re-verified before the harness run.
- **Result.** Harness green with 459 review items (= baseline) in both masters-only and full modes. cl100k figures: `token_after_revision.md`.

## Final correction pass (after Phase E; dispositions in FINDINGS_DISPOSITIONS "Phase E")

Backup: `_pre_final_backup/` (annexes in `_pre_final_backup/strategy/`). DECISION_REGISTER and PROJECT_STATE were re-checked at the start and still held the round-2 edits; nothing had reverted.

- **GOVERNANCE.** Q-9 interim stop scoped away from incident and recovery rows 10, 13–15, 20; §1 rule 4 pending Q-40 (interim both required, stop); "Unauthorized classes" sentence; DATA-ISO PREVIEW exception; harness row clarified; row 4 trigger and Preview listing; row 9 GOV-A4 stop clause and CC-PIN alias-move note (Q-6); rows 11b and 18 authority model pending Q-39; row 15 interpretation label; BX-14 (retries) and BX-15 (injection) proposed; trace-privacy proposal.
- **ARCHITECTURE_GUIDE.** Production activation is on the critical path.
- **ACTIVE_DEVELOPMENT_PLAN.** Pilot estimate is a lower bound (S1G7, RISK2-R7 plan, Q-6 excluded); PSS-13 relabelled; §7 Phase E done, exit criterion, preservation deliverable, Q-41.
- **DECISION_REGISTER.** t3u §4 and §13 cite. **PROJECT_STATE.** Repository id, harness row, WP-GOV-2 status.
- **OPEN_QUESTIONS / CLARIFICATION_REQUEST.** Q-5, Q-6, Q-9, Q-30 extended; new Q-39, Q-40, Q-41; CR renumbered 1–29.
- **strategy/.** Owner-Mac, budget extension, spike scope, proxies and gated-click performer aligned with GOVERNANCE; S-10; RISK1-R1–R8; OTD-15 owner; cost-aggregation, trace-privacy and owner-wait proposals; report scope; shadow runs; consequential-approval slice gap.
- Acceptance package assembled in `../phase-f/` (ACCEPTANCE_PACKAGE, OWNER_COVER, scope, preservation, migration and rollback, scenario roll-up, token summary, effort; frozen copy in `phase-f/masters/` with SHA256SUMS). Not sent.
