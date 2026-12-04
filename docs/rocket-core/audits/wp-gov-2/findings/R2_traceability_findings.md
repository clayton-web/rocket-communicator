# WP-GOV-2 Phase C, audit round 2: Decision Preservation and Historical Traceability (role 4 of 4)

Auditor: independent traceability context. Date: 2026-12-04, about 03:00–03:40 PT (UTC-7).
Package reviewed: `phase-d/` masters and handover annexes after round-1 corrections and the t3u coherence pass, pinned to main `d2c7f6d`.

## Independence and inputs

- I formed these conclusions only from: `director/t1u_*` and `director/t3u_*`; the six phase-d masters, OPEN_QUESTIONS, CLARIFICATION_REQUEST, WP-S1-0_RECONCILIATION, RCA_CITATION_MAP, the traceability matrix (`.csv` and `.md`) and CHANGELOG; `strategy/STAGE1_RECONCILIATION.md`, `OPEN_TECHNICAL_DECISIONS.md` and `TASK_HISTORY_TELEMETRY_REPORTING.md`; the phase-a matrix, evidence_bundle, source_inventory and `raw-text/`; and in the repo `docs/DECISIONS.md`, `scripts/docs-governance/**`, `rulings/README.md`, `decisions/README.md` (plus ADR-021, the cited DATA_RETENTION, ENGINEERING_WORKFLOW and STAGE1 scope lines), and the PROJECT_CONSTITUTION authority section. I also used `phase-d/check_harness.sh` and `harness_result.txt`.
- **Disclosure.** One repo-wide `rg` accidentally matched lines in `phase-d/FINDINGS_DISPOSITIONS.md`. I disregarded that output, and no finding relies on it. While checking the RCA map I also hashed (but did not read) the same-named files in `phase-a/raw/`; see TRACE-R2-015. I did not read `phase-c/`, the other `phase-c-r2/` roles or `_pre_coherence_backup/`. I messaged no agent.
- **Read-only.** I wrote nothing outside `phase-c-r2/traceability/`. The harness ran in my own scratch copy (`phase-c-r2/traceability/harness-scratch`, checked out at `d2c7f6db…`, origin remote removed). The original clone is untouched: clean, at `a499b13`.

## Verified (no finding)

- **The frozen baseline is preserved.**
  - `docs/DECISIONS.md` SHA-256 is `36ddd8a4…f700a0` in both the clone and `d2c7f6d`. The baseline JSON is `ea95e226…6dc6f3`. `MASTER_ARCHITECTURE.md` is byte-identical (`19185dd5…`).
  - PR #8 changed only four non-Markdown files.
  - Harness: "165 identical, 0 relocated, 0 changed against the frozen baseline".
- **DECISION_REGISTER indexes; it does not alter.** It holds no decision text and adds no communicator decisions. It correctly states that the live register runs D001–D182 against a D001–D165 frozen baseline.
- **No new D### tokens.** The package (masters and the three annexes in scope) uses 12 distinct D-tokens: D001, D017, D019, D113, D114, D115, D157, D158, D162, D165, D168 and D182. Each resolves to the real record with a consistent meaning; the harness reports 0 hard failures. The qualified forms (P0-Dn, DEV-Dn, OPA-Dn, RISK1/RISK2, PS/PSS, OTD) have one or two digits.
- **Both residual-risk series are present.** GOVERNANCE §3 has RISK1-R1–R8 and RISK2-R5–R8. HISTORY (RISK1-R6) and RETRY-AFTER (RISK1-R5) are standing controls, and their wording matches RCA#517.
- **The proposals are labelled.**
  - PSS-1–14 are "PROPOSED … none is in force" (ACTIVE_DEVELOPMENT_PLAN §6, STAGE1_RECONCILIATION banner, DECISION_REGISTER §1).
  - PS-1–5 are in GOVERNANCE §5.2.
  - OTD-01–20 carry "Recommendation (non-binding)".
  - All 14 PSS rows map 1:1 to S-1…S-14.
- **Gaps are listed, not reconstructed.** These are open questions, not rebuilt text: Q-9 (coordinator text), Q-11 (condensed "verbatim" files), Q-12 (no Android ruling original), position 883 unavailable, and OTD-04 (Touchbase).
- **Quotations check out.** Every quoted ruling string of 18 or more characters in the masters, checked mechanically against `raw-text/`, the director files and the repo docs, was found, except the paraphrases in TRACE-R2-014.
- **The RCA map resolves.** 61 of 62 entries resolve to `phase-a/raw-text/` with matching SHA-256 prefixes. Every `RCA#n` cited in the masters and the three annexes has a map row. The t1u and t3u hashes match.
- **The matrix keeps its history.** All 118 phase-a rows are still in the 168-row phase-d matrix. Class changes are annotated.

## Findings

### TRACE-R2-001 — High — PSS-5, PSS-11 and PSS-12 would supersede communicator law through a Rocket Core ruling

- **Affected:** ACTIVE_DEVELOPMENT_PLAN §6 (PSS-5, PSS-11, PSS-12); OPEN_QUESTIONS Q-28; CLARIFICATION_REQUEST item 5; STAGE1_RECONCILIATION S-5, S-11, S-12; DECISION_REGISTER §6. Requirements: D158 and the GOVERNANCE §1 interim rule; t1u §2 and §4; t3u §13–§14.
- **Evidence:**
  - GOVERNANCE §1: "Rocket Core documents never amend communicator law, and communicator law changes only through `docs/DECISIONS.md`."
  - PSS-5 proposes to "Authorize an emitter and a metadata-only usage and cost ledger class". It names the decider as "**Retention control: owner and director**", against D113, the communicator rank-3 decision.
  - PSS-11 supersedes "Stage 1 §5.7 and D162".
  - PSS-12 supersedes the DATA_RETENTION 30-day content scrub, with "**Retention control: owner**". DATA_RETENTION is rank-4 communicator law under the PROJECT_CONSTITUTION authority table, and its telemetry and retention classes come from D113.
  - Q-28 asks for "one batch ruling" from the director, plus the owner for PSS-5, 9 and 12.
  - Only Q-22 (D-C against D157) offers the option that "a communicator decision must be recorded". PSS-5, 11 and 12 do not.
- **Operational consequence:** a director or owner batch acceptance of Q-28 could be read as superseding D113, D162 and DATA_RETENTION, with no new record in `docs/DECISIONS.md`. That is exactly the silent supersession of communicator law the brief forbids. Implementation would then contradict operative rank-3 and rank-4 text that the D158 model and the harness still treat as current.
- **Recommended correction:**
  - State in PSS-5, PSS-11 and PSS-12, in Q-28 and in CLARIFICATION item 5 that acceptance only _authorizes proposing_ a communicator decision. The supersession takes effect only when a new decision is recorded in `docs/DECISIONS.md` (amending or superseding D113 and D162 "in part" per the D158 withdrawal rule, with DATA_RETENTION updated by its owning WP).
  - Alternatively, ask the director whether Core history and the ledger fall outside D113, D162 and DATA_RETENTION altogether, giving the same (a)/(b) options as Q-22.
  - Apply the same treatment to PSS-14 wherever D157 is involved.

### TRACE-R2-002 — Medium — The ADR-021 conflict is framed only as a Phase 0 limit

- **Affected:** ARCHITECTURE_GUIDE §2 (Telemetry row) and §5 (conflicts list); DECISION_REGISTER §4 (ADR-021 "Documented"; "Phase 0 'no production emitter'"); PSS-5; STAGE1_RECONCILIATION S-5; TASK_HISTORY §3.
- **Evidence:**
  - The ADR-021 header reads: "Status: Documentation contract required by ruling 4.7. **Implementation not authorized.**" and "Approval: Record the fields. Do not build a dashboard or a logger that stores prompts."
  - The masters cite only the "Not in Phase 0" clause ("no production emitter (Phase 0)").
  - Phase 0G is closed (RCA#782).
- **Operational consequence:** a reader can infer that the emitter restriction lapsed when Phase 0 closed. The operative, unscoped status "Implementation not authorized" is never named as the thing PSS-5 must supersede.
- **Recommended correction:** quote both ADR-021 clauses (the status line and "Not in Phase 0") in the AG conflicts list, DR §4 and PSS-5. Set the ADR-021 ruling status in DR §4 to "Documented; implementation not authorized".

### TRACE-R2-003 — Medium — D162 is misstated in the supersession list

- **Affected:** ACTIVE_DEVELOPMENT_PLAN PSS-11 ("Stage 1 §5.7 and D162: raw input not retained"); STAGE1_RECONCILIATION S-11 (same wording, plus "No conflict if accepted"); CLARIFICATION_REQUEST item 5 table, row 11.
- **Evidence:**
  - D162 permits raw manual input "only to support Owner proposal review", for a "maximum raw-input lifetime" of "7 days from successful interpretation". Its scope is Owner-authored communicator Capture input.
  - TASK_HISTORY §1 states this correctly ("kept for 7 days maximum"). The masters do not.
- **Operational consequence:** the director would rule on the wrong premise, and it stays unclear whether D162 even governs Core instructions.
- **Recommended correction:**
  - Restate PSS-11 as: RCA#127 §4.3 and STAGE1 §5.7 say raw input is "not stored by default beyond the active need". D162 says Owner manual-capture raw input is kept for at most 7 days, for review only, and never becomes learning evidence.
  - Ask whether D162 applies to Core instructions at all.
  - Replace "No conflict if accepted" with an explicit statement of what acceptance does.

### TRACE-R2-004 — Medium — D113's behaviour and learning prohibitions are not mapped against t3u §10–§11

- **Affected:** ARCHITECTURE_GUIDE §5 conflicts list; DECISION_REGISTER §6 (the §8–§10 row has no §11 row); OTD-11.
- **Evidence:**
  - D113 says operational telemetry "must **never** drive product behaviour, alter business state, or be promoted into learning input", and "operational telemetry must not silently become training data or a learning signal".
  - t3u §11 is titled "Continuous optimization and learning". It requires using operational evidence to identify and prioritize improvements to Core's own workflows, and t3u §10 adds "automation opportunities".
  - The masters escalate only the retention and classification angle ("short-lived", the ledger class). Also, "short-lived" is DATA_RETENTION's wording, not D113's.
  - BX-9 (no automatic production change) partly mitigates.
- **Operational consequence:** an optimization or recommendation feature built on UsageRecord or telemetry could breach D113 without anyone having flagged the conflict.
- **Recommended correction:**
  - Add a DR §6 row for t3u §11 → D113 (and D155 learning evidence), and an AG conflicts row.
  - Ask in OTD-11 whether the ledger is "operational telemetry" or a new class, and whether recommendation generation counts as "driving product behaviour".
  - Attribute "short-lived" to DATA_RETENTION.

### TRACE-R2-005 — Medium — The matrix lacks STRAT-PSS-1…7, and the prior-decision rows carry no supersession back-references

- **Affected:** traceability_matrix.csv/.md. Requirements: t3u §18 "identify affected prior decisions"; t3u §19 "Explicitly superseded sequencing decisions".
- **Evidence:**
  - The STRAT rows are only PSS-8…14, POLICY and OTD. The CHANGELOG's "9 STRAT rows" are those nine.
  - PSS-1…7 appear only inside the T3U-3, 4, 5, 8, 9, 10 and 14 flags.
  - The rows for the decisions those proposals would supersede carry no PSS flag: RM-1 (PSS-1), RM-2 (PSS-2), RM-4 (PSS-3), RM-3 (PSS-4), ADR-021 (PSS-5), ADR-002 (PSS-14), U-5 and K5 (PSS-9), SEQ-10, D-E, WP-S1-0 scope and WP-S1-1 gate (PSS-7), and RM-6/A9 (PSS-13). Only R-D carries one (PSS-6).
  - RM-1 still reads "active … Deferred until Stage 1 MVP complete".
- **Operational consequence:** someone who traces from a prior decision cannot see that a pending proposal would supersede it. The matrix cannot serve as the list of explicitly superseded sequencing decisions.
- **Recommended correction:** add STRAT-PSS-1…7 rows. Add a "PSS-n proposed (not in force)" flag to every affected prior-decision row.

### TRACE-R2-006 — Medium — t3u §1 and §19 (and t1u §10) are untraced; t3u's "supersedes previous amendments" clause is unresolved

- **Affected:** traceability matrix (no T3U-1, T3U-19 or T1U-10 rows); PRODUCT_ROADMAP §2; DECISION_REGISTER §3.
- **Evidence:**
  - t3u §1: "It supersedes previous amendments covering these subjects."
  - No document identifies which prior amendments (owner or director) that clause supersedes, or states that none were found.
  - PSS-8 relies on "t1u §10 order", but t1u §10 has no matrix row; t1u appears only in the WP-GOV-2 mandate row.
- **Operational consequence:** the reach of t3u's own supersession clause is undetermined. Earlier amendments on browser strategy, telemetry or reporting could be treated as live or as superseded inconsistently.
- **Recommended correction:**
  - Add a T3U-1 row listing the amendments superseded (or "none located; ask the owner" in the clarification package).
  - Add a T3U-19 row mapping each expected deliverable to its file.
  - Add a T1U-10 row flagged "PSS-8 proposed".

### TRACE-R2-007 — Medium — The roadmap wording presents RCA#813 §3 as already amended

- **Affected:** GOVERNANCE §1 Tier 1 row ("the roadmap in RCA#813 §3 as amended by t3u"); PRODUCT_ROADMAP §2 heading ("supersedes the earlier owner sequence on these subjects").
- **Evidence:**
  - ACTIVE_DEVELOPMENT_PLAN PSS-1 says "RCA#813 §3 ordering … binding until accepted".
  - PRODUCT_ROADMAP §2 itself later says the earlier rulings "stay binding until the director accepts PSS-1…".
  - t1u §4: "Any proposed substantive supersession requires explicit director acceptance and applicable owner approval."
- **Operational consequence:** a fresh coordinator reading Tier 1 or the roadmap heading could treat the browser-first sequence as already in force. Those two lines silently pre-empt PSS-1, 2, 3, 7 and 8.
- **Recommended correction:**
  - Reword the Tier 1 row as: "RCA#813 §3 roadmap; t3u owner strategy (its sequencing supersessions pending PSS-1–3, 7, 8)".
  - Reword the roadmap heading as: "owner-approved strategic sequence; execution sequencing changes pending PSS".

### TRACE-R2-008 — Medium — The communicator authority ranks are misstated, and the rule Q-23 needs is not cited

- **Affected:** GOVERNANCE §1, "Communicator product law" paragraph; Q-23; CLARIFICATION item 3.
- **Evidence:**
  - D158's rank-4 list is ARCHITECTURE, API_CONTRACT/OpenAPI, SECURITY_AND_PRIVACY and WORKFLOWS, and it places "review checklist" below authority.
  - The PROJECT_CONSTITUTION authority table adds DATA_RETENTION (rank 4) and BRAND.md (rank 4, scoped). It lists ENGINEERING_WORKFLOW and REVIEW_CHECKLIST as **"Below authority"**, and states: "The list is exhaustive: every active document sits at one of these ranks, and a document not named here is **below authority**."
  - GOVERNANCE calls ENGINEERING_WORKFLOW and REVIEW_CHECKLIST communicator law "ranked by D158", and attributes exhaustiveness to D158.
- **Operational consequence:**
  - Process documents are overstated as product law.
  - The director is asked Q-23 without the controlling text. Read literally, that text places every `docs/rocket-core/` record (MASTER, ADRs and rulings) below authority within the communicator repository.
- **Recommended correction:**
  - Correct the paragraph to match the constitution table, cited as PROJECT_CONSTITUTION §Authority model (D158).
  - Quote the "not named here is below authority" sentence in Q-23 and CLARIFICATION item 3.

### TRACE-R2-009 — Medium — GOV-A6 residual clauses are not itemized, and closing A6 (PS-5) would drop them

- **Affected:** GOVERNANCE GOV-A6 ("Retained by name, pending Q-5") and PS-5; ACTIVE_DEVELOPMENT_PLAN PSS-7.
- **Evidence:** RCA#643 A6 contains clauses that outlive PR #7:
  - Step 9: "Stage 1 implementation begins only after Phase 0G formal closure, WP-GEN-1 merge and verification, and director acceptance of the reconciled scope."
  - "No concurrent ci.yml modifications."
  - The generator failure exception: "stop retries and escalate".

  PS-5 proposes closing A6 as E and keeps carve-outs only for A4 (CONFIG-STOP, the Ignored Build Step, SECRETS). A6 step 9 is a Stage 1 sequencing decision but does not appear in the PSS-7 prior-decision list.

- **Operational consequence:** accepting PS-5 or PSS-7 could drop the "director acceptance of the reconciled scope" start condition and the ci.yml concurrency rule, with nobody having decided to drop them.
- **Recommended correction:** list A6's surviving clauses in GOVERNANCE and in PS-5. Add A6 step 9 to the PSS-7 "prior decision" cell (and to the S-7 row).

### TRACE-R2-010 — Medium — The matrix and the masters disagree on class and status

- **Affected:** traceability_matrix against DECISION_REGISTER §5 and GOVERNANCE §3. Requirement: t1u §5, where class sets expiry.
- **Evidence:**
  - The matrix has U-1, U-4, U-5, K2 and K3 as **A** (permanent). DR §5 classes U-1, U-3, U-4 and U-5 as **D**, and K2, K3 and K4 as **D**.
  - The matrix has R-S1-R5 as "closed / E" and R-S1-R7 as "closed; reconfirm at later gates / E". GOVERNANCE has RISK1-R5 as "Standing → RETRY-AFTER" and RISK1-R7 as reconfirmed through §5.1.
- **Operational consequence:** it is ambiguous whether the Stage 1 AI limits and route restrictions expire with Stage 1, and whether the Retry-After rule is still standing.
- **Recommended correction:** align the matrix with the register's ruling: U-1, 3, 4, 5 and K2–K4 as D, with the closure condition stated; R-S1-R5 as B pointing to the RETRY-AFTER row; R-S1-R7 as B pointing to §5.1. Or record the disagreement as a question.

### TRACE-R2-011 — Medium — D-C, D-B and S1-E operative clauses depend on transcript-only RCA#797, whose in-repo home is now proposed for deferral

- **Affected:** ARCHITECTURE_GUIDE §2 (class D table); DECISION_REGISTER §5; WP-S1-0_RECONCILIATION (files 4 and 7); ACTIVE_DEVELOPMENT_PLAN §4 (WP-S1-0 "Deferrable").
- **Evidence:**
  - RCA#797 D-C requires that the shared mechanism "must not be independently exposed as an approval-bypass route", and requires proof of "strict approval binding, transactional execution, cross-actor and cross-organization isolation, legacy bypass rejection, concurrent confirmation, lost-response reconciliation and permission revocation".
  - D-B: "must remain accessible after conversation expiry … without introducing a second task system".
  - No master carries these clauses. The only place they survive is the matrix note "shared persistence not a bypass route".
  - The verbatim repo files for RCA#797 and RCA#813 are WP-S1-0 files 4 and 7. Option B (recommended) and PSS-7 defer WP-S1-0, so the only resolver is off-repo (`/workspace/…/phase-a/raw-text`).
- **Operational consequence:** these proof obligations are exactly what WP-S1-4 and the browser approval gate must satisfy. A masters-only coordinator would miss them, and their durable source is not in the repository.
- **Recommended correction:**
  - Add a one-line pointer in AG §2 (D-C and D-B rows) naming the proof list and the non-bypass clause.
  - State in WP-S1-0_RECONCILIATION that under any option the verbatim files for RCA#797 and RCA#813 (or the RCA_CITATION_MAP durable home) land in the first authorized docs PR.

### TRACE-R2-012 — Low — Stale matrix rows after WP-GEN-1 closure

- **Affected:** traceability_matrix: SEQ-10 ("step 6 merge pending"); WP-GEN-1 acceptance ("Merge requires separate owner authorization"); WP-GEN-1 design ("implemented"); WP-S1-0 scope (its applicability omits the t3u §20 hold); R-S2-R7 and R-S2-R8 (applicability copied as "for the current development stage", whereas R7 is "CONDITIONALLY ACCEPTED for the Phase 0G merge" (RCA#707) and R8 has no stage term).
- **Evidence:** PROJECT_STATE and the t3u §20 text "WP-GEN-1 remains CLOSED".
- **Operational consequence:** these rows contradict PROJECT_STATE, and they misstate the scope of RISK2-R7 that Q-27 asks about.
- **Recommended correction:** update the status and applicability cells, citing the WP-GEN-1 closure record and RCA#707 §3.

### TRACE-R2-013 — Low — ID qualifiers are applied inconsistently

- **Affected:** the matrix (R-S1-Rn and R-S2-Rn, against the register's RISK1 and RISK2 form); STAGE1_RECONCILIATION §3 ("ADR-014 (D4)", "M8–M11, A1–A6, R5–R8"); CHANGELOG ("D4 bypass-list evidence"); OPEN_QUESTIONS Q-5 and CLARIFICATION item 6 (bare "A4", which collides with CC-A4).
- **Evidence:** DECISION_REGISTER §1: "always qualify bare 'R5', 'E2', 'C5', 'G1' and 'D1'."
- **Operational consequence:** these collision-prone IDs reach handover text. "D4" can mean P0-D4 (ADR-014), DEV-D4 (bypass) or P0G-D4, and "R5–R8" names no series.
- **Recommended correction:** apply the Q-8 scheme throughout: RISK1/RISK2 in the matrix, P0-D4, DEV-D4, GOV-A4, and RISK2-R5–R8.

### TRACE-R2-014 — Low — Paraphrases are presented as quotations

- **Affected:**
  - ARCHITECTURE_GUIDE §5: "no new infrastructure now", attributed to RCA#813 §5. The source says: "No new monitoring infrastructure is authorized at this stage."
  - GOVERNANCE PS-4: "commit only when asked". ENGINEERING_WORKFLOW says: "Committing and pushing happen only when the user explicitly asks for them in the session."
  - PRODUCT_ROADMAP §4: the W1 example "Follow up with the owner of <address> about <issue> on Friday", which is not found in RCA#797 or the evidence bundle.
- **Operational consequence:** the first paraphrase broadens the restriction from monitoring infrastructure to all infrastructure, which distorts the PSS-4 and PSS-6 analysis. K7 and VERBATIM discipline also requires that quotation marks mean exact text.
- **Recommended correction:** use the exact source text, or drop the quotation marks and mark the text as a paraphrase.

### TRACE-R2-015 — Low — The RCA map's resolver path is ambiguous

- **Affected:** RCA_CITATION_MAP header and the RCA#792 row.
- **Evidence:**
  - The header puts the extracts in `/workspace/wp-gov-2-audit/phase-a/` without naming a subfolder.
  - 61 of 62 hashes match `phase-a/raw-text/`.
  - `phase-a/raw/` holds same-named files whose SHA-256 prefixes differ for every one of the 61.
  - The RCA#792 extract (`…-0792-assistant-deliverableB.txt`) exists only in `raw/`, not `raw-text/`. Its hash was not verified within my permitted scope.
- **Operational consequence:** anyone following "phase-a/" can resolve to the wrong byte set and see hash mismatches. RCA#792 provenance (the S1G1–S1G8 wording) is not verifiable from the stated set.
- **Recommended correction:** name `phase-a/raw-text/` explicitly, and copy or verify the RCA#792 extract there with its hash (or state which directory it is hashed in).

### TRACE-R2-016 — Low — The phase-d harness run did not include the annexes or package files

- **Affected:** `phase-d/check_harness.sh`; the CHANGELOG claim "green, 459 items (equal to the baseline)".
- **Evidence:**
  - The script copies only the nine master and annex files, not `strategy/*.md`, CLARIFICATION_REQUEST or CHANGELOG.
  - With all of them staged in my scratch copy, the result is still green (0 hard failures; 165, 0, 0), but there are **467** human-review items against 459. The 8 new named-clause citations include "D113 classification ruling", "D113 interpretation", "D113 limits telemetry", "D162 limits", "D157 conflict is flagged" and "D157 relation is escalated".
- **Operational consequence:** none today. If the annexes are committed, the reviewer workload claim is understated.
- **Recommended correction:** run the harness against every file proposed for the repository, and report the review-item delta.

### TRACE-R2-017 — Low — Core-side naming in the bucket table sits next to D157 without an inline marker, and D115 is not considered

- **Affected:** ACTIVE_DEVELOPMENT_PLAN §4, the "Essential" bucket ("WP-S1-2: Core persistence extended with Request, **Task**, Execution, Approval and UsageRecord"); DECISION_REGISTER §6.
- **Evidence:**
  - D157: "A parallel Task model … requires its own approved architecture decision."
  - Q-29 and PSS-14 exist, but this row does not cite them.
  - D115 (P1 observability seam "and nothing broader"; no new "telemetry endpoint, or vendor") is cited only as a "never retained" source and is not assessed against t3u §9 provider telemetry.
- **Operational consequence:** a reader could take the bucket row as an endorsed Core Task model.
- **Recommended correction:** add "[Q-29, PSS-14]" to the row. Note D115's P1 scope in the DR §6 index, as "assessed: P1-scoped" or as a conflict.

### TRACE-R2-018 — Low — An architecture conclusion is stated as settled

- **Affected:** ARCHITECTURE_GUIDE §5: "So Rocket must own a browser engine behind a provider-neutral adapter that lives outside `packages/rocket-core`".
- **Evidence:** the need for an engine follows from the assessment. Its adapter placement and hosting are open (OTD-01, OTD-02, PSS-6, Q-29), and t3u §20 authorizes nothing.
- **Operational consequence:** a design proposal reads as a ruling.
- **Recommended correction:** label the adapter placement "(proposal; OTD-02)".

### TRACE-R2-019 — Info — The harness's own test suite fails at `d2c7f6d`, independently of this package

- **Affected:** `scripts/docs-governance/__tests__`; any claim that "the harness is green".
- **Evidence:**
  - `node --test scripts/docs-governance/__tests__/*.test.mjs` gives 71 tests, 68 pass and 3 fail, both with and without the drafts.
  - The assertions expect the last record to be D181, but the register ends at D182: "'D182' !== 'D181'" and "182 !== 181".
  - `verify-decisions.mjs` itself is green.
- **Operational consequence:** none for WP-GOV-2, which t1u §2 forbids from touching the harness. But "harness green" must mean the verify command only.
- **Recommended correction:** record it as a PROJECT_STATE observation (V) for the owning communicator WP. Make no change under WP-GOV-2.
