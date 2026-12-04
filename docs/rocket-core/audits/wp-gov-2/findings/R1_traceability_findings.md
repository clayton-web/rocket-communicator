# WP-GOV-2 Phase C, round 1: Decision Preservation and Historical Traceability audit (role 4 of 4)

Auditor: independent review context, 2026-12-04 (PT). Baseline: clone at `a499b13`. I checked `git status` and it is clean. `docs/DECISIONS.md` SHA-256 is `36ddd8a4…f98f700a0`, and the scratch copy is identical.

**Inputs read.** t1u verbatim; phase-a `open_questions.md` (context only), `traceability_matrix.csv/.md`, `evidence_bundle.md`, `source_inventory.md` (header only), `raw/` and `raw-text/`; the six phase-b masters and `WP-S1-0_RECONCILIATION.md`; phase-b `check_harness.sh` and `harness_result.txt`; in the clone (read-only): `docs/DECISIONS.md` (D158, D165 and D168 headings), `scripts/docs-governance/**` (`ids.mjs`, `paths.mjs`, `citations.mjs`, README), `rulings/README.md`, `decisions/README.md`, the PROJECT_CONSTITUTION authority section, and the claims in `rocket-core/README.md` and `.prettierignore`.

**Independence note.** I did not read other auditors' outputs. A few multi-file `grep` runs over `phase-b/*.md` printed one-line matches from `phase-b/README.md`: a D165 token count, and a line listing ruling filenames. I did not use those lines for any finding.

**Methods.** I wrote my own scripts (`scratch/verify.py`). They normalize whitespace, compare repo ruling files with the transcript text, compute 8-word shingle coverage, recompute SHA-256 for every evidence-bundle block, and compare each bundle block with `raw-text/`. I re-ran the D165 harness in my own scratch copy (`scratch/repo`, origin remote removed), placing the six masters and the reconciliation note under `docs/rocket-core/`.

Severity scale: critical / high / medium / low / informational.

---

## High

### TRACE-R1-001: Series-1 residual risks R5–R8 (RCA#517) are dropped from the masters, although GOVERNANCE says both series are kept

- **Severity:** High
- **Affected:** GOVERNANCE_AND_SECURITY §3 ("Residual risks accepted") and line 77; DECISION_REGISTER §1 (RISK1 qualifier only).
- **Evidence:**
  - GOVERNANCE §3 says "Both series are kept here until ruled." Its table lists RISK1-R1, R2, R3 and R4, and RISK2-R5 to R8. **RISK1-R5, R6, R7 and R8 appear nowhere in the masters.** A grep for `RISK1-R[5-8]`, `co-author` and `Retry-After` across phase-b finds nothing.
  - RCA#517 (evidence_bundle §2): R5 says "Do not reopen the completed recovery gate or treat successful recovery as a general authorization to disregard future Retry-After responses." R6 says "Preserve commit history. The platform-generated Co-authored-by trailers do not establish Clayton's personal authorship…"
  - RCA#782 §2 (raw-text pos 782, line 44): "Retain **all existing residual risks** and standing controls, including R5, R6, R7, M8–M11, A1–A6…"
  - The Phase A matrix itself marks `R-S1-R6` "active (no history rewrite), B → GOVERNANCE_AND_SECURITY" and `R-S1-R7` "closed; reconfirm at later gates". Neither appears in the target document.
- **Operational consequence:**
  - A coordinator reading only the masters loses the standing "preserve commit history" rule and the Retry-After non-precedent.
  - Under the Current column of the authorization matrix (row 3), nothing forbids a history rewrite. That ban appears only inside proposal PS-2.
  - This is a silent narrowing of the retained risks, contrary to t1u §2 ("Preserve all binding architectural decisions") and §4 ("must not silently override a binding requirement").
- **Recommended correction:**
  - Add RISK1-R5 to R8 to GOVERNANCE §3, each with its RCA#517 pointer and its current state as recorded. Do not invent closure.
  - Move "preserve commit history; no history rewrite" into the Current column of matrix row 3.
  - Keep Q-7 open on which series RCA#793, #797 and #820 mean. RCA#782's "all existing residual risks" suggests both.

---

## Medium

### TRACE-R1-002: Stage 1 operational gates S1G1–S1G8 come from the coordinator's Deliverable B, not from director text, and are untracked

- **Severity:** Medium
- **Affected:** ACTIVE_DEVELOPMENT_PLAN §4 ("Operational gates"); GOVERNANCE §5 rows 8, 11 and 12; DECISION_REGISTER §1 S1G row; PRODUCT_ROADMAP §3 (cites "RCA#792 §3.1" for exclusions); traceability matrix.
- **Evidence:**
  - `raw/0a5a0df6-pos-0792-assistant-deliverableB.txt` is an **assistant** message ("Deliverable B, for the director"). Its gate table G1–G8 (lines 533–540) is the only definition of these gates.
  - RCA#797 accepts the "work-package structure" and mentions "Before G1 authorization" (D-D), but it does not restate G1–G8.
  - RCA#792 has no row in the traceability matrix and is not indexed in evidence_bundle §1.
  - The same pattern (director acceptance of coordinator-defined text) is flagged for M1–M7 as Q-9, but not for S1G.
- **Operational consequence:** Gate wording that controls production migration, live writes and Android distribution rests on coordinator text without the provenance flag that t1u §3 requires ("Do not reconstruct… from summaries"). A later dispute over what a gate covers has no director wording to settle it.
- **Recommended correction:**
  - Add a matrix row for RCA#792 (Deliverable B) marked "coordinator text accepted by structure in RCA#797".
  - Index it in evidence_bundle §1 and add its hash.
  - Tag the S1G definitions `[PENDING-DIRECTOR]` alongside Q-9, or add them to the consolidated clarification request.

### TRACE-R1-003: The authority hierarchy places Rocket Core rulings above communicator rank-4 domain contracts, against D158's exhaustive ranking

- **Severity:** Medium (substantive conflict; escalate, do not resolve here)
- **Affected:** GOVERNANCE_AND_SECURITY §1 (Tier 2 versus Tier 4; Tier 1 lists `docs/DECISIONS.md`).
- **Evidence:**
  - PROJECT_CONSTITUTION §Authority model (D158): "The list is exhaustive: every active document sits at one of these ranks, and a document not named here is **below authority**." Rank 4 is the domain contracts (ARCHITECTURE.md, API_CONTRACT.md/OpenAPI, SECURITY_AND_PRIVACY.md, WORKFLOWS.md, DATA_RETENTION.md).
  - The GOV tier table puts "Binding director rulings… `docs/rocket-core/`, `rulings/`" at Tier 2 and "communicator domain contracts (rank 4 under D158)" at Tier 4, with Rule 1: "A higher tier controls a lower one."
  - Rule 3 ("Rocket Core documents do not amend communicator product law") limits the risk but does not cover the rank-4 contracts explicitly.
  - D158 is rank 3, not "owner-approved strategic decisions" (Tier 1). The register's Notes describe it as an "Owner decision", so Tier 1 placement is arguable.
- **Operational consequence:** An agent could read a director ruling (for example RCA#127 §2.3 on the legacy approve route) as overriding `API_CONTRACT.md` or OpenAPI without a DECISIONS.md amendment. The constitution's Amendment section forbids that: "Silent drift is forbidden."
- **Recommended correction:**
  - State explicitly that, for communicator artifacts, D158 ranks govern and Rocket Core tiers apply only within the Rocket Core domain.
  - Alternatively, raise this as a director/owner question. Do not decide it in the draft.

### TRACE-R1-004: The ID qualifier scheme misses two further deviation series (RCA#737, RCA#759), so DEV-D1–D3 stays ambiguous

- **Severity:** Medium
- **Affected:** DECISION_REGISTER §1 (DEV-D1…D11 row); open_questions Q-8.
- **Evidence:**
  - RCA#737 lines 7–9: "Accept D1 CRLF normalization… Accept D2 ruleset API rate limiting as a bounded evidence gap."
  - RCA#759 lines 9–11: "Accept deviations D1–D3 as disclosed. D1 acceptance is specific to Operation A and does not establish a precedent for implicit execution clearance."
  - RCA#782 lines 30–42: merge deviations "D1 and D3 are closed… D8 is accepted… D4 remains a bounded evidence gap".
  - The register maps DEV-D1…D11 only to RCA#782, #828, #848, #865 and #905.
- **Operational consequence:**
  - "DEV-D1" can mean three different deviations.
  - The standing non-precedent statement in RCA#759 ("does not establish a precedent for implicit execution clearance") is not preserved anywhere. That matters directly to PS-4, the GO relaxation.
- **Recommended correction:**
  - Add qualifiers such as `PR7ADM-D1/D2` (RCA#737) and `OPA-D1…D3` (RCA#759), or record them as separate series in §1.
  - Carry the RCA#759 non-precedent clause into the GO row of GOVERNANCE §3.
  - Use one or two digits only, so the harness stays safe.

### TRACE-R1-005: Deferred hardening items H1–H7 (RCA#643 §3) are missing from every master and from the matrix

- **Severity:** Medium
- **Affected:** PRODUCT_ROADMAP §5 and GOVERNANCE (class F); traceability matrix; DECISION_REGISTER §1.
- **Evidence:**
  - RCA#643 (raw-text lines 104–110): "H1, H2, H4, H6 and H7 remain deferred. H3 actual installation permissions review is mandatory read-only work. Permission changes are not authorized. H5 availability and configuration may be inspected. No changes." A1 also says "H4 remains deferred."
  - A grep for `\bH[1-7]\b` across phase-b and the matrix returns nothing.
  - Like M1–M7, the definitions sit in the coordinator's report.
- **Operational consequence:** Class F items (t1u §5) are lost from the active record. A future least-privilege or Deployment Checks effort would not know they were deferred rather than rejected.
- **Recommended correction:** Add H1–H7 as F (H3 and H5 as read-only B/D) with an RCA#643 pointer, and extend Q-9 to cover their coordinator-authored definitions.

### TRACE-R1-006: GOV-A2 turns a PR #7-specific requirement into a general rule without marking the interpretation

- **Severity:** Medium
- **Affected:** GOVERNANCE §3 GOV-A2; matrix row 7 ("GOV-A2 deployment acknowledged").
- **Evidence:**
  - RCA#643 A2: "The **future PR #7** merge authorization MUST explicitly include the expected automatic production-target deployment…"
  - GOV-A2 reads: "**A** merge authorization into main must explicitly include…"
  - Later rulings retain "A1–A6" by name only (RCA#782 line 44; RCA#820 §6).
  - Q-5 asks only about A4 and A6.
- **Operational consequence:**
  - The generalization is conservative, but it was made silently.
  - The same retained-by-name problem affects A5 ("MUST be resolved before PR #7 merge authorization").
  - Readers cannot tell director wording from drafter interpretation.
- **Recommended correction:**
  - Quote the original scope and label the general reading "interpretation pending Q-5".
  - Widen Q-5 to "which parts of A1–A6 are standing, and in what generalized form".

### TRACE-R1-007: ARCHITECTURE_GUIDE declares repo deliverable 21 superseded by an unaccepted draft

- **Severity:** Medium
- **Affected:** ARCHITECTURE_GUIDE §4, "Detailed design" row.
- **Evidence:** The row says "Deliverable 21 is superseded by DECISION_REGISTER §7." The file is `docs/rocket-core/deliverables/21-outstanding-decisions.md`. DECISION_REGISTER §7 itself only says "replaces `OPEN-DECISIONS.md` **once accepted**". No PS-n marker exists, and no ruling supersedes deliverable 21.
- **Operational consequence:** This is a silent supersession by a Tier 5 draft, contrary to GOVERNANCE §1 Rule 2 and t1u §4.
- **Recommended correction:** Make it conditional ("proposed to be superseded on acceptance") and list it as a proposed supersession for director acceptance.

### TRACE-R1-008: The DEV-D4 (bypass-list) closure evidence is cited but not preserved

- **Severity:** Medium
- **Affected:** ACTIVE_DEVELOPMENT_PLAN §3 gate 3; PROJECT_STATE "DEV-D4"; matrix row D4 ("Coordinator reported both lists EMPTY (pos 883 relay)").
- **Evidence:**
  - Position 883 is in neither `raw/`, `raw-text/` nor the evidence bundle index.
  - RCA#905 says only "Both rulesets match the approved baseline, including explicitly EMPTY bypass lists" (line 43), as a merge-preparation requirement, not a closure.
  - RCA#828 line 52 says: "Close D4 upon explicit verification of both empty bypass lists."
- **Operational consequence:** D4 is a WP-S1-1 start-gate condition (RCA#813 §7). The only evidence that it was satisfied is untraceable in the acceptance package.
- **Recommended correction:** Extract pos 883 (and whatever position holds the coordinator report) verbatim into the bundle with a hash. Keep Q-10 open. Do not mark D4 closed.

### TRACE-R1-009: ADR "in principle" status rests on the condensed copy and a wrong count, although the verbatim source exists

- **Severity:** Medium
- **Affected:** DECISION_REGISTER §4 footnote; ARCHITECTURE_GUIDE §3 item 1 ("Twelve are still 'in principle'"); open_questions Q-13 and G-11.
- **Evidence:**
  - Verbatim RCA#86 (raw-text pos 86, line 25): "The batch ADR text verification is accepted based on the supplied report."
  - The register attributes this to "The condensed RCA#86 record".
  - RCA#39 lines 451–481: "APPROVE IN PRINCIPLE, SUBJECT TO TEXT VERIFICATION… Do not mark all twelve ADRs unconditionally approved solely on the basis of this batch ruling."
  - `decisions/README.md` marks **nine** ADRs "Approved in principle" (002, 003, 004, 005, 008, 010, 011, 013, 016), not twelve.
- **Operational consequence:**
  - The clarification package asks the director to confirm something the verbatim record already states.
  - The ADR count in an active master is wrong.
  - Whether "verification accepted" converts the nine ADRs to full approval remains a genuine interpretive question.
- **Recommended correction:**
  - Cite the verbatim RCA#86 line from the evidence bundle.
  - Correct the count to nine, noting that the batch was twelve.
  - Narrow Q-13 to the interpretive point only.

### TRACE-R1-010: The traceability matrix lacks rows for several active requirement sources

- **Severity:** Medium
- **Affected:** `traceability_matrix.csv/.md` (deliverable F-2).
- **Evidence:** My script found no matrix row whose source cites any of these, although the masters rely on them:
  - RCA#115, #127 and #144 (active Stage 1 scope rulings, including the RCA#127 §2/§2.3/§4.4 approval-route and lifecycle requirements);
  - `PHASE_ANDROID_COORDINATOR_RULING.md` (Decisions A–F, including the six separately authorized operations in §1D and backend enforcement);
  - RCA#792 (S1G gates);
  - REC-E1–E5 (RCA#707 §2);
  - CC-PIN (RCA#162 and #169, state per #782);
  - PREVIEW and SECRETS (RCA#247 §7, RCA#643 A4);
  - H1–H7;
  - the RCA#737 and #759 deviations;
  - RISK2-R5's ".github/workflows changes require explicit scope authorization and independent diff review" mitigation.

  Closed rulings (RCA#151–#615) are indexed only in evidence_bundle §1. That is acceptable for E-class records.

- **Operational consequence:** The matrix cannot show that every active requirement reached a master. Reviewers cannot detect omissions like TRACE-R1-001 and TRACE-R1-005 from the matrix.
- **Recommended correction:** Add the missing rows with source, class and target. Add a completeness check: every evidence_bundle §1 entry with status Active/C/B has at least one matrix row.

---

## Low

### TRACE-R1-011: Classes differ between the matrix and the register

- **Severity:** Low
- **Affected:** traceability_matrix versus DECISION_REGISTER §5.
- **Evidence:**
  - K1: matrix D, register B. K5: matrix A, register E. U-2 and U-3: matrix D, register "A / F". R-A: matrix D, register "B / E". D-E: matrix D, register E.
  - The matrix records A4 and A6 as "closed (package complete)", but GOVERNANCE treats them as in force pending Q-5.
- **Operational consequence:** The class decides whether a restriction carries into general governance (t1u §5), so inconsistent classes give inconsistent carry-over.
- **Recommended correction:**
  - Pick one class per ID, with the register authoritative.
  - Set the matrix A4/A6 status to "pending Q-5", not "closed".

### TRACE-R1-012: D-E is recorded as wholly superseded, but only its sequencing was superseded

- **Severity:** Low
- **Affected:** DECISION_REGISTER §5, D-E row ("E… Superseded by RCA#820 §3").
- **Evidence:** RCA#797 D-E has two clauses: "WP-S1-0 may proceed before WP-GEN-1 is merged… subject to… D4 verification" and "No functional Stage 1 implementation may begin until the complete start gate is satisfied." RCA#820 §3 supersedes only "the previous preference for parallel… repository execution".
- **Operational consequence:** The start-gate clause is still restated elsewhere (RCA#813 §7, ACTIVE_DEVELOPMENT_PLAN §3), so the practical risk is low. The register still misstates the extent of the supersession.
- **Recommended correction:** Mark D-E "superseded in part (sequencing); start-gate clause active (D)".

### TRACE-R1-013: GOV-A3 and GOV-A1 condensations drop clauses

- **Severity:** Low
- **Affected:** GOVERNANCE §3, GOV-A1 and GOV-A3.
- **Evidence:** RCA#643 A3: "Rollback of an incorrectly configured new ruleset remains permissible only within the approved rollback scope." RCA#643 A1: "H4 remains deferred." Neither clause appears in the masters.
- **Operational consequence:** The ruleset rollback exception and its bound are invisible. This matters for scenario testing of "unauthorized ruleset modification".
- **Recommended correction:** Add the A3 rollback clause, with its pointer, to GOV-A3 or to matrix row 9.

### TRACE-R1-014: RCA#637's "standing R1–R4 residual-risk mapping supplied by the parent" is untracked

- **Severity:** Low
- **Affected:** DECISION_REGISTER §1; GOVERNANCE §3.
- **Evidence:** RCA#637 §1: "ACCEPTED the standing R1–R4 residual-risk mapping supplied by the parent." It is unclear whether this is series 1 or a separate mapping. The definition is coordinator text.
- **Operational consequence:** A possible third R-series, or a confirmation of series-1 R1–R4, is not reconciled.
- **Recommended correction:** Add it to Q-7 and cite the coordinator text if it is retrievable.

### TRACE-R1-015: The t136u/t137u-to-RCA# mapping is inferred but not labelled as inferred

- **Severity:** Low
- **Affected:** DECISION_REGISTER §3 rows for RCA#797 and #813; WP-S1-0_RECONCILIATION files 4 and 7.
- **Evidence:** RCA#820 line 5 ("response to director ruling t137u"), §1 ("R-A through R-D are confirmed", which are defined in RCA#813), and RCA#813 line 169 ("historical t136u verbatim ruling") support t137u = RCA#813 and t136u = RCA#797. No source states the mapping directly.
- **Operational consequence:** K8 requires "byte-identically from the original transcript". The wrong message would produce a false verbatim record.
- **Recommended correction:**
  - Label the mapping "inferred from RCA#813 line 169 and RCA#820 §1".
  - Have WP-S1-0 confirm the turn ID against the director-chat turn before transcription.

### TRACE-R1-016: The integrity-coverage figures cannot be reproduced

- **Severity:** Low
- **Affected:** evidence_bundle §3; Q-0a; inventory notes.
- **Evidence:** My 8-word shingle coverage (transcript shingles found in the repo file, whitespace-normalized) gives MASTER_ARCHITECTURE 0.984 (Phase A: 0.995), PHASE0_RULINGS 0.957 (0.976), PHASE0A 0.936 (0.995), PREP 0.172 (0.227) and CONSOLIDATED 0.040 (0.101). The generating script is not in phase-a (`gen.py` only prints the header).
- **Operational consequence:** The qualitative conclusions hold (three near-verbatim files, two condensed). The quoted numbers cannot be audited.
- **Recommended correction:** Ship the comparison script, or quote the conclusions without precise figures.

### TRACE-R1-017: The t1u "verbatim" record carries an inserted attribution line, and its hash convention is undocumented

- **Severity:** Low
- **Affected:** `director/t1u_director_acceptance_verbatim.md`; evidence_bundle §1 (SHA `ef86d3f9…`).
- **Evidence:**
  - Line 2 of the file, "(Verbatim as pasted by the owner…)", is not director text.
  - The file's SHA-256 is `81bc0b4a…`. The recorded `ef86d3f9…` matches the content with the trailing newline stripped (verified).
  - This is the same class of issue as MASTER_ARCHITECTURE's attribution line, which the package itself flags (Q-0a).
- **Operational consequence:** It shows the same inconsistency the package criticizes elsewhere. Hash verification by a third party fails unless they know the convention.
- **Recommended correction:**
  - Move the attribution into a sidecar or header outside the verbatim block.
  - State the hashing convention (bytes, trailing newline) once in the bundle header.

### TRACE-R1-018: The condensed non-authoritative summary `rulings/PHASE_STAGE1_SCOPE_RULING.md` is not indexed

- **Severity:** Low
- **Affected:** DECISION_REGISTER §3, RCA#115 row.
- **Evidence:** `rulings/README.md` lists it as "Non-authoritative condensed summary… points at the verbatim file". The register row names only the verbatim file.
- **Operational consequence:** A reader who finds the condensed file has no register entry telling them it is non-authoritative.
- **Recommended correction:** Add "(condensed summary `PHASE_STAGE1_SCOPE_RULING.md` is non-authoritative)" to the row.

### TRACE-R1-019: PS-5 (closing GOV-A4) does not account for SECRETS deriving partly from A4

- **Severity:** Low
- **Affected:** GOVERNANCE §5 PS-5; §3 SECRETS row ("RCA#643 A4, RCA#247 §7").
- **Evidence:** A4: "Do not expose secret values or Deploy Hook URLs. Any unexpected configuration requires STOP and escalation." PS-5 says the lasting principle survives in GOV-M9 and M10. It does not mention SECRETS.
- **Operational consequence:** If PS-5 is accepted, one of SECRETS' two sources becomes "closed" without a note.
- **Recommended correction:** State in PS-5 that the A4 secret-handling clause survives as SECRETS.

---

## Informational (verified, no defect)

### TRACE-R1-020: The D165 harness stays green, and no new D### tokens are created

- I re-ran `node scripts/docs-governance/verify-decisions.mjs` in my own scratch copy.
  - **Unmodified a499b13:** `RESULT: green — 0 hard failures, 459 human-review item(s)`; 5103 bare and 133 range citations; 1282 files.
  - **With the six masters plus WP-S1-0_RECONCILIATION placed in `docs/rocket-core/` and staged:** `RESULT: green — 0 hard failures, 459`; "165 identical, 0 relocated, 0 changed against the frozen baseline"; 5116 bare and 135 range citations; 1289 files; 435 named-clause citations, unchanged.
- The `\bD\d{3}\b` tokens in the masters are D001, D158, D165, D168 and D182, plus the ranges D001–D165 and D001–D182 (both ascending, both resolving).
- Every qualified ID (P0-D1, DEV-D10, D-A and so on) has one or two digits, or a letter, so `ID_TOKEN` ignores it.
- DECISION_REGISTER quotes no DECISIONS.md decision text. It indexes by pointer only.
- `docs/DECISIONS.md` and the harness are byte-unchanged.
- **Caveat:** the harness checks only tracked files and repo-wide citations. It does not check the masters' prose accuracy.

### TRACE-R1-021: The six rulings files labelled verbatim are exact, and the transcript extracts are faithful

- RCA#115, 127, 133, 144, 162 and 169 equal their repo files byte for byte, apart from one trailing newline.
- All 55 evidence-bundle verbatim blocks match `raw-text/` after whitespace normalization.
- Every recorded SHA-256 matches the extracted text.
- `raw-text/` equals `raw/` with the tool wrapper removed (spot-checked on pos 115).

### TRACE-R1-022: The MASTER_ARCHITECTURE "byte-for-byte" premise in t1u §2 is factually inexact, and the drafts did not resolve it silently

- The repo file differs from RCA#18: it has an attribution line and Markdown tables.
- ARCHITECTURE_GUIDE and the register leave the file untouched and record the discrepancy as `[PENDING-DIRECTOR Q-0a]`. That is correct handling.
- PREP and CONSOLIDATED are confirmed condensed (Q-11). Five README "Stored byte for byte" claims are confirmed inaccurate for all five files.

### TRACE-R1-023: The Android coordinator ruling has no transcript source, and the gap is listed, not reconstructed

- `PHASE_ANDROID_COORDINATOR_RULING.md` has 0.0 shingle coverage against every transcript text in `raw-text/`.
- The register lists it as condensed with Q-12, and `rulings/README.md` agrees ("does not call that file verbatim").
- No reconstruction was attempted. This satisfies t1u §3.

---

## Unresolved substantive items for the consolidated director package (recorded, not resolved)

- **TRACE-R1-001:** retention of series-1 R5–R8 (extends Q-7).
- **TRACE-R1-002 and TRACE-R1-005:** provenance of S1G1–S1G8 and H1–H7 (extends Q-9).
- **TRACE-R1-003:** Rocket Core tiers versus D158 ranks for communicator rank-4 contracts (new question).
- **TRACE-R1-004:** the RCA#759 non-precedent clause, relevant to PS-4.
- **TRACE-R1-006:** generalized reading of A1–A6 (extends Q-5).
- **TRACE-R1-008:** D4 closure evidence (Q-10).
