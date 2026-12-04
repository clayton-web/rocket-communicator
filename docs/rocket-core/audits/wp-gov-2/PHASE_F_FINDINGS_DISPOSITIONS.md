# WP-GOV-2 Phase D: round-1 and round-2 findings and dispositions

**Sources:**

- Round-1 findings: `phase-c/{architecture,governance,ops,traceability}/findings.md`, read independently and cross-reviewed only in this phase.
- Pre-revision baseline: `phase-b/`.

**Dispositions:**

- **C** = corrected in the drafts.
- **C+E** = drafting corrected, with the substantive decision escalated.
- **E** = escalated to the director or owner (`CLARIFICATION_REQUEST.md`).
- **R** = rejected, with evidence.
- **D** = deferred, with the reason given.
- **N** = informational, no defect; confirmed.

**Abbreviations:** GOV = GOVERNANCE_AND_SECURITY, AG = ARCHITECTURE_GUIDE, ADP = ACTIVE_DEVELOPMENT_PLAN, DR = DECISION_REGISTER, PS = PROJECT_STATE, PRM = PRODUCT_ROADMAP, OQ = OPEN_QUESTIONS, MAP = RCA_CITATION_MAP, TM = traceability_matrix (phase-d copy), TOK = token_after_revision.

## Architecture (17)

| ID          | Sev  | Disp | Edit                                                                                                                                               | Residual risk                                                     |
| ----------- | ---- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| ARCH-R1-001 | High | C    | AG §2 is split into class A principles and class D Stage 1 restrictions. DR §5 reclasses D-A, D-B, D-C and R-D as D. TM classes updated            | The director may still restate classes. No law changed            |
| ARCH-R1-002 | High | C    | AG §2 "Property writes" row: the five-part permanent ADR-014 check. DR §4 ADR-014                                                                  | None                                                              |
| ARCH-R1-003 | High | C+E  | AG §3 table of MASTER sections narrowed by later rulings. Precedence rule _proposed_, with an interim rule (Q-24)                                  | Until Q-24 is ruled, unclear cases stop and escalate              |
| ARCH-R1-004 | High | E    | Verified against `docs/DECISIONS.md` D157 itself; no approving communicator decision found. DR §2 statement corrected. AG §2 D-C row flagged. Q-22 | Blocks WP-S1-2 to WP-S1-4 until ruled                             |
| ARCH-R1-005 | Med  | C    | AG §2 "Systems of record" now follows MASTER §9 (snapshots and caches with provenance)                                                             | None                                                              |
| ARCH-R1-006 | Med  | C    | AG §4 pending delta `followUpAt` → `followUpLocalDate`. Export surface noted                                                                       | None                                                              |
| ARCH-R1-007 | Med  | C    | AG §4 list of stale passages until WP-S1-0 lands                                                                                                   | The list is not exhaustive. WP-S1-0 must reconcile the whole file |
| ARCH-R1-008 | Med  | C    | DR §1 adds DLB-R/E/C, S1G = DLB G, P0A-Dec5, PR7ADM and OPA. The "don't collide" claim is scoped. Q-8                                              | The scheme still needs approval                                   |
| ARCH-R1-009 | Med  | C    | PRM §4 points to Android ruling §11 as the controlling list. The "release" citation is corrected to Android ruling §1D                             | None                                                              |
| ARCH-R1-010 | Med  | C    | AG §2 adds rows for raw input, the lifecycle defaults (class D), the ADR-020 namespace, ADR-019, ADR-001, idempotency preference and client flags  | None                                                              |
| ARCH-R1-011 | Med  | C    | AG §4: deliverables are "reference design (non-binding)"                                                                                           | Deliverables are excluded from the handover token sets (TOK note) |
| ARCH-R1-012 | Med  | C+E  | AG §4 and DR §7 now treat retiring `OPEN-DECISIONS.md` and the deliverable 21 status as proposals. Q-14                                            | —                                                                 |
| ARCH-R1-013 | Low  | C    | AG §3 and DR §4: nine per README, out of a batch of twelve. ADR-007 discrepancy added to Q-13                                                      | Q-13 stays interpretive                                           |
| ARCH-R1-014 | Low  | C    | D-E wording (DR §5). Legacy route moved to ADR-002 (AG §2, DR §4). Merge observation moved to PS                                                   | None                                                              |
| ARCH-R1-015 | Low  | C    | Execution hierarchy removed from AG class A. It now sits in PRM §2 (t3u preference) and AG §5                                                      | None                                                              |
| ARCH-R1-016 | Info | C    | Q-0a and the AG header now state the exact delta (one attribution line plus a Markdown table). The 0.995 figure is removed                         | None                                                              |
| ARCH-R1-017 | Info | C    | GOV-M8 quotes the exact job names                                                                                                                  | None                                                              |

## Governance and security (21)

| ID         | Sev  | Disp | Edit                                                                                                                                                                                  | Residual risk                      |
| ---------- | ---- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| GOV-R1-001 | High | C    | GOV §5 row 1 split into 1a (free) and 1b (owner per operation, counts only, READ-ONLY-UI). New READ-ONLY-UI control in §3                                                             | None                               |
| GOV-R1-002 | High | C    | The PR environment now includes PM main and PM production. PM-REL control. §5.1 item 7                                                                                                | None                               |
| GOV-R1-003 | High | C    | Rows 7a and 7b, each with its own authorization, preflight and GO. §5.1 merge checklist. Normal merge only, no branch deletion, and post-merge failure means stop                     | None                               |
| GOV-R1-004 | High | C    | The FB legend says Preview shares production credentials. Row 3 requires G5 enumeration. PS-1 rationale corrected and made conditional                                                | PS-1 remains a proposal (Q-1)      |
| GOV-R1-005 | Med  | C    | DELEGATE control and row 16                                                                                                                                                           | None                               |
| GOV-R1-006 | Med  | C    | WF-REVIEW control, row 6, and PS-3 exclusion                                                                                                                                          | None                               |
| GOV-R1-007 | Med  | C    | GOV-A4 row quotes the lasting clauses. PS-5 now requires CONFIG-STOP, the Ignored Build Step in §5.1, and SECRETS. Still a proposal (Q-5)                                             | —                                  |
| GOV-R1-008 | Med  | C    | PS-2 and PS-3 exclusions (post-merge CI, Retry-After, WP limits, ENV-GUARD). The numbers are flagged as coordinator proposals                                                         | —                                  |
| GOV-R1-009 | Med  | C    | GOV §4 class D table with closure conditions. ADP §1 WP-S1-0 limits                                                                                                                   | None                               |
| GOV-R1-010 | Med  | C+E  | Tier 4 "changed by" wording corrected (scope authorization plus WF-REVIEW). Communicator-law placement moved out of the tiers and marked pending, with an interim stop. Q-18 and Q-23 | Until ruled, a conflict means stop |
| GOV-R1-011 | Med  | C    | Row 12 security conditions                                                                                                                                                            | None                               |
| GOV-R1-012 | Med  | C    | Rows 11a and 11b                                                                                                                                                                      | None                               |
| GOV-R1-013 | Med  | C+E  | RISK2-R7 row scoped. Activation plan required in row 9 and S1G7. Q-27                                                                                                                 | —                                  |
| GOV-R1-014 | Low  | C    | GOV-A3 row with RCA#670 §5 and the rollback clause                                                                                                                                    | None                               |
| GOV-R1-015 | Low  | C    | CC-A0 marked E. CC-PIN sources corrected (originating ruling not identified, Q-6). PMC-A1 interim scope                                                                               | None                               |
| GOV-R1-016 | Low  | C    | EVIDENCE control. PS uses V/R/I/U                                                                                                                                                     | None                               |
| GOV-R1-017 | Low  | C    | GOV-M11 reclassed as B, trigger-gated, and named in rows 9 and 16. Removed from PRM §5                                                                                                | None                               |
| GOV-R1-018 | Low  | C    | SECRETS cites ADR-015 and ADR-019                                                                                                                                                     | None                               |
| GOV-R1-019 | Info | C    | Re-pinned to `d2c7f6d`. Closure evidence incorporated (Q-19 resolved)                                                                                                                 | None                               |
| GOV-R1-020 | Info | N    | Labelling retained. Narrowing WP-S1-0 is noted in the REC                                                                                                                             | —                                  |
| GOV-R1-021 | Info | E    | BASE, NO-AUTO, GO and FRESH-15 are kept as B, pending Q-1, Q-2 and Q-4                                                                                                                | —                                  |

## Operational efficiency (16)

| ID         | Sev  | Disp               | Edit                                                                                                                                                                                                             | Residual risk                                                        |
| ---------- | ---- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| OPS-R1-001 | High | C                  | TOK reports "masters alone" and "comparable" separately. The comparable rows are the headline, and the operating-set figures are conditional on Phase E                                                          | The comparable figures show an **increase** (see TOK)                |
| OPS-R1-002 | Med  | C                  | The comparable set adds PHASE0C, the README, the annexes and the transcripts                                                                                                                                     | None                                                                 |
| OPS-R1-003 | Med  | C                  | Transcript part re-counted independently: 17,062, 6,821 and 25,736, matching. TOK states that it lies outside the active set                                                                                     | RCA#797 and RCA#813 become repo files through WP-S1-0                |
| OPS-R1-004 | High | C                  | `OPEN_QUESTIONS.md` annex (Q-0a to Q-31, one line each, with what each blocks) is in the handover set                                                                                                            | None                                                                 |
| OPS-R1-005 | High | C                  | `RCA_CITATION_MAP.md`: one row per RCA position (62), with the extract path, SHA-256 and a proposed durable in-repo home                                                                                         | The extracts live off-repo until preservation is authorized (Q-20)   |
| OPS-R1-006 | High | E                  | GOV §7 lists options a, b and c (Q-25), with an interim snapshot rule. "Merge" is removed from PROJECT_STATE's own triggers, because the auditor showed it self-recurses under every option. No option is chosen | Until ruled, the in-repo state may be stale. A §5.1 read is required |
| OPS-R1-007 | High | C+E                | GOV-M1–M7 row: an interim stop note, a pointer to the coordinator definitions and a one-line summary labelled as coordinator text. Q-9                                                                           | Until Q-9, the authoritative wording is unconfirmed                  |
| OPS-R1-008 | Med  | C                  | State lives only in PS. ADP keeps conditions and pointers. AG and DR show ruling status only                                                                                                                     | None                                                                 |
| OPS-R1-009 | Med  | C+E                | GOV §1.1 roles and minimum escalation content. The post-WP-GOV-2 maintainer is Q-26                                                                                                                              | —                                                                    |
| OPS-R1-010 | Med  | C                  | GOV §5.1 checklist compiled from existing controls. PHASE0C §4.1 pointer. Identifiers in PS                                                                                                                      | None                                                                 |
| OPS-R1-011 | Med  | C                  | Row 15 (stop on any discrepancy). No materiality threshold invented                                                                                                                                              | Over-stopping is possible. A threshold would need a ruling           |
| OPS-R1-012 | Low  | C                  | GOV §7 PROJECT_STATE rules (soft cap of about 800 tokens; no strategy; latest closure only). Closed and strategic rows removed from PS                                                                           | None                                                                 |
| OPS-R1-013 | Low  | C (part), D (part) | PS duplication removed: the matrix references PS-n only. Adoption step defined in GOV §7. DRAFT banners and t1u self-references are **deferred** to adoption, because they are still needed while drafts         | —                                                                    |
| OPS-R1-014 | Low  | C                  | GOV §7 loading guidance                                                                                                                                                                                          | Not yet measured as a section-level set                              |
| OPS-R1-015 | Low  | C                  | ADP §1 and §2: the WP-S1-0 prerequisites are given correctly                                                                                                                                                     | None                                                                 |
| OPS-R1-016 | Info | N                  | —                                                                                                                                                                                                                | —                                                                    |

## Decision preservation and traceability (23)

| ID           | Sev  | Disp          | Edit                                                                                                                                                                                                                                                                                                                         | Residual risk                                                     |
| ------------ | ---- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| TRACE-R1-001 | High | C             | GOV §3 adds RISK1-R1 to R8 in full. HISTORY and RETRY-AFTER controls. HISTORY is in row 3, Current column. Q-7 stays open on which series is meant                                                                                                                                                                           | None                                                              |
| TRACE-R1-002 | Med  | C+E           | S1G provenance flagged (ADP §4, DR §1 and §3). RCA#792 added to the TM and the MAP, with a hash. Q-9 widened. The Phase A bundle index is left unchanged (read-only baseline); the MAP indexes it instead                                                                                                                    | —                                                                 |
| TRACE-R1-003 | Med  | E             | Q-23, with an interim stop on conflict (GOV §1)                                                                                                                                                                                                                                                                              | —                                                                 |
| TRACE-R1-004 | Med  | C             | PR7ADM and OPA qualifiers. The RCA#759 non-precedent clause is in GO and PS-4                                                                                                                                                                                                                                                | None                                                              |
| TRACE-R1-005 | Med  | C+E           | H1–H7 in GOV §3 (F; H3 and H5 read-only). Q-9                                                                                                                                                                                                                                                                                | —                                                                 |
| TRACE-R1-006 | Med  | C+E           | GOV-A2 quotes the PR #7 wording, and the general reading is labelled as an interpretation. Q-5 widened                                                                                                                                                                                                                       | —                                                                 |
| TRACE-R1-007 | Med  | C             | AG §4: deliverable 21 is historical, and its retirement is a proposal (Q-14)                                                                                                                                                                                                                                                 | None                                                              |
| TRACE-R1-008 | Med  | C+E (part), D | Position 883 is not available in `raw/` or `raw-text/`, so it cannot be extracted (deferred until supplied). The evidence is instead preserved by pointer and hash to `WPGEN1_D9_CLOSURE_AND_GO.md` (owner API, both EMPTY, 08:03Z) and `WPGEN1_POST_MERGE_CLOSURE.md` (owner UI, 09:16Z). D4 is **not** marked closed. Q-10 | Gate #3 stays open until the director confirms                    |
| TRACE-R1-009 | Med  | C             | DR §4 footnote quotes verbatim RCA#86. The count is nine. Q-13 narrowed                                                                                                                                                                                                                                                      | None                                                              |
| TRACE-R1-010 | Med  | C             | 41 rows added to the TM (the 23 listed sources plus 18 t3u rows). Completeness check: every bundle §1 entry marked Active, retained or standing has a TM row (RCA#18 via the MA-* rows, RCA#309 via CT-PM)                                                                                                                   | None                                                              |
| TRACE-R1-011 | Low  | C             | Classes aligned with the register (K1 B, K5 D, U-2 F, R-A B/E, D-E E/D). A4 and A6 set to "in force pending Q-5"                                                                                                                                                                                                             | None                                                              |
| TRACE-R1-012 | Low  | C             | D-E: E/D. Only the sequencing was superseded                                                                                                                                                                                                                                                                                 | None                                                              |
| TRACE-R1-013 | Low  | C             | GOV-A3 rollback clause. GOV-A1 "H4 remains deferred"                                                                                                                                                                                                                                                                         | None                                                              |
| TRACE-R1-014 | Low  | E             | Added to Q-7                                                                                                                                                                                                                                                                                                                 | —                                                                 |
| TRACE-R1-015 | Low  | C             | The mapping is labelled "inferred" in DR §3 and the REC, and is confirmed before transcription                                                                                                                                                                                                                               | None                                                              |
| TRACE-R1-016 | Low  | C             | Coverage figures removed from the masters. Qualitative conclusions only                                                                                                                                                                                                                                                      | Phase A figures stay unreproducible. They are no longer relied on |
| TRACE-R1-017 | Low  | C (part), D   | The MAP states the hash convention (file bytes) and the t1u hash including the attribution line. Moving the attribution line is **deferred**: `director/` is outside the Phase D write scope                                                                                                                                 | —                                                                 |
| TRACE-R1-018 | Low  | C             | DR §3 RCA#115 row                                                                                                                                                                                                                                                                                                            | None                                                              |
| TRACE-R1-019 | Low  | C             | PS-5 keeps SECRETS                                                                                                                                                                                                                                                                                                           | None                                                              |
| TRACE-R1-020 | Info | N             | Re-run at `d2c7f6d`: green, 0 hard failures, 459 review items (same as baseline). 165 identical                                                                                                                                                                                                                              | —                                                                 |
| TRACE-R1-021 | Info | N             | —                                                                                                                                                                                                                                                                                                                            | —                                                                 |
| TRACE-R1-022 | Info | N             | Q-0a retained                                                                                                                                                                                                                                                                                                                | —                                                                 |
| TRACE-R1-023 | Info | N             | Q-12 retained                                                                                                                                                                                                                                                                                                                | —                                                                 |

## Totals (77 findings: 0 critical, 14 high)

| Disposition                            |  Count |                        High |
| -------------------------------------- | -----: | --------------------------: |
| Corrected (C)                          |     54 |                          10 |
| Corrected and escalated (C+E)          |      9 | 2 (ARCH-R1-003, OPS-R1-007) |
| Escalated only (E)                     |      5 | 2 (ARCH-R1-004, OPS-R1-006) |
| Corrected in part, rest deferred (C/D) |      3 |                           0 |
| Rejected (R)                           |      0 |                           0 |
| No defect (N)                          |      6 |                           0 |
| **Total**                              | **77** |                      **14** |

- No finding was rejected. Every factual claim checked against source held, including the communicator text (D157), RCA#517 R5–R8 and RCA#643 H1–H7.
- **Critical and High status:** all 14 High findings have been corrected in the drafts or turned into a director question with an interim rule that keeps the existing controls in force. The four that need a ruling are ARCH-R1-003 (Q-24), ARCH-R1-004 (Q-22), OPS-R1-006 (Q-25) and OPS-R1-007 (Q-9).

## Owner amendment t3u (received mid-revision; folded in, nothing authorized)

| Item                                     | Handling                                                                                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Sequence (§3)                            | PRM §2. PSS-1 to PSS-3, PSS-7, PSS-8 (ADP §6). Q-28                                                                                           |
| Architecture (§4–§5, §8–§12)             | AG §5. Conflicts with D157, ADR-002 and R-D escalated (Q-29, PSS-6, PSS-14). Telemetry and retention conflicts (PSS-4, PSS-5, PSS-11, PSS-12) |
| Security (§13)                           | GOV §6 BX-1 to BX-9 and matrix rows 17–20. Strict: all browser execution is not authorized (t3u §20)                                          |
| Reclassification and milestone (§14–§15) | ADP §4 (proposed buckets) and §5                                                                                                              |
| External actions in the four categories  | Q-30 (row 11b unchanged)                                                                                                                      |
| Workflow status (§2)                     | PRM §3. Q-16 and Q-15 resolved. Touchbase MISSING (OTD-04)                                                                                    |
| Register and matrix (§18)                | DR §3 t3u row, DR §6 affected-decision index, 18 T3U rows plus 9 STRAT rows (coherence pass)                                                  |
| Scenarios (§18)                          | Carried to Phase E. Not started here                                                                                                          |
| Strategy annexes (§6–§7, §16, §19)       | `strategy/` (8 annexes; another workstream). The coherence pass aligned the masters: PSS-n = S-n; OTD index in OQ and CR                      |

---

# Round 2: findings and dispositions (correction pass, not a third audit round)

**Sources:** `../phase-c-r2/{architecture,governance,ops,traceability}/findings.md`. 84 findings: 16 high, 40 medium, 23 low, 5 informational. Disposition codes as above. "Q-n" items are in `OPEN_QUESTIONS.md` and `CLARIFICATION_REQUEST.md`. No new `D` + three-digit token. Nothing put into force; no conflict resolved by drafting.

## High findings (16)

| ID           | Disp | Edit                                                                                                                                                                                                                                                                         | Escalation                                      |
| ------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| ARCH-R2-001  | C+E  | AG §3 rows for MASTER §27, §28, §29; ADP §6 PSS-15; ADP §5 and annex mark slice 2 "not adopted"; DR §6; TM STRAT-PSS-15                                                                                                                                                      | Q-28 (PSS-15), Q-24 (stage-scoped ADR horizons) |
| ARCH-R2-002  | C+E  | Stop and report routes labelled a proposed supersession of K2 and U-1 (PSS-16) in ADP §4, annex WP-S1-1 row, DR §6, TM                                                                                                                                                       | Q-28 (PSS-16)                                   |
| ARCH-R2-003  | C+E  | ADP §4, MVA §5, TTR and FIRST_MILESTONE P2 record the ADR-002 and ADR-020 conflict; "not a second task table" claim withdrawn; Core "Task" naming flagged                                                                                                                    | Q-29 (naming, tables), PSS-14, PSS-17           |
| ARCH-R2-004  | C+E  | GOV BX-12 (proposed): deterministic pre-submit read-back of the payload hash just before submit; Core, not the runner, verifies; AI never performs the gated click. AG §5                                                                                                    | Q-33                                            |
| ARCH-R2-005  | E    | AG §2 Approvals row quotes RCA#127 §2; AG §5 conflicts table; no winner picked                                                                                                                                                                                               | Q-33                                            |
| ARCH-R2-006  | C+E  | ADR-014 kept verbatim (AG §2). Scope gap for outside-system browser writes and `propertyId` binding flagged (AG §5, GOV row 18)                                                                                                                                              | Q-35                                            |
| ARCH-R2-007  | C+E  | ADP §5 defines the environment (D-D test, synthetic until S1G7 and ADR-015/CC-PIN lift); S1G7 and ADR-015 on the critical path; S1-F/D-D conflict recorded (AG §5)                                                                                                           | Q-36, Q-6                                       |
| ARCH-R2-008  | C    | PSS-9 relabelled a relaxation in ADP §6, GOV §6, annex S-9, OTD-15, OQ                                                                                                                                                                                                       | Q-28 (owner and director)                       |
| GOV-R2-001   | C+E  | GOV BX-10 binding site-policy control from t3u §5 (no proxies, IP rotation, owner-device routing, CAPTCHA solving, fingerprint evasion). OTD-03 restated as a conflict with **no recommended exception** (annex and OQ); BEA row 5 corrected                                 | Q-32                                            |
| GOV-R2-002   | C+E  | GOV BX-11 excludes GitHub, Vercel, Supabase, WAF, DNS and vault consoles from allowlists and from the owner-Mac relay (RCA#169 §5, RCA#828 §3)                                                                                                                               | Q-32 (isolated profile)                         |
| GOV-R2-003   | C+E  | GOV §5.1 merge block: preflight, GO expiry and content, authorization must state (no standing recovery authority), post-merge production, Auto-assign and WAF checks (RCA#737, 759, 670, 828, 905); rows 7a/7b point to it                                                   | Q-5 (PR #7-specific items)                      |
| OPS-R2-001   | C    | Token tables now include annexes; H-a to H-h rows with H-e as the realistic correct handover; GOV §7 load guidance names the handover set                                                                                                                                    | —                                               |
| OPS-R2-002   | C    | ADP §7: round-2 corrections → Phase E → one package (t1u §12) relayed by the owner; clarification not sent before Phase E; first development step (P0) named as pending authorization. CR status line                                                                        | —                                               |
| OPS-R2-003   | C+E  | ADP §5, PRM §3, FIRST_MILESTONE §1, OTD-06: Research comps were executor fetches, browser path UNVERIFIED; excluded and unchecked sources listed; Dropbox Sign fallback not demonstrated and has an API (t3u §5); false "every run used Grok Bot's own browser" line removed | OTD-06                                          |
| OPS-R2-006   | C    | GOV §7 maintenance row for `strategy/` annexes (event-driven; frozen as Tier 7 on acceptance)                                                                                                                                                                                | —                                               |
| TRACE-R2-001 | C+E  | ADP §6 communicator-law note: PSS-5, 11, 12 and 14 (where D157 is involved) take effect only through a `docs/DECISIONS.md` decision unless the director rules Core records outside those rules. DECISIONS.md not amended                                                     | Q-37                                            |

## Medium, low and informational findings (68)

| ID              | Sev  | Disp     | Edit or evidence                                                                                                                                    |
| --------------- | ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| ARCH-R2-009     | Med  | C        | AG §2 class A notes horizons (ADR-002 stages 1–3; ADR-004 Phase 0 and stages 1–3; Stage 1 specifics under PSS)                                      |
| ARCH-R2-010     | Med  | C+E      | AG §3 and Q-24 cover owner amendments, broadening rulings and MASTER §39                                                                            |
| ARCH-R2-011     | Med  | C+E      | PSS-10 names "additional business capabilities"; browser track in or out of Stage 1 → Q-30                                                          |
| ARCH-R2-012     | Med  | C        | AG §2 R-D positive requirement; PSS-6 re-anchored on MASTER §5 and RCA#813 §4                                                                       |
| ARCH-R2-013     | Med  | C+E      | D-C browser use marked a proposal (AG, ADP §4, annex); Q-22, Q-29 on the critical path (ADP §5)                                                     |
| ARCH-R2-014     | Med  | D        | Runner option (c) step driver to be defined by the spike (OQ OTD-02); design work, not a drafting defect                                            |
| ARCH-R2-015     | Med  | C+E      | See GOV-R2-001; Q-32                                                                                                                                |
| ARCH-R2-016     | Med  | C+E      | Slice 2 departs from RCA#813 §6 Documents definition and t3u §5 order (ADP §5); Q-30                                                                |
| ARCH-R2-017     | Med  | C        | ADR-before-implementation note (ADP §6, AG §5), incl. Core-to-runner identity under ADR-019                                                         |
| ARCH-R2-018     | Med  | C        | Browser audit uses the `AuditEvent` field pattern in a Core-schema table (AG §5, TTR, ADP §4)                                                       |
| ARCH-R2-019     | Low  | D        | State-vocabulary mapping deferred to the WP-S1-2' design; no ruling text affected                                                                   |
| ARCH-R2-020     | Low  | C        | PSS-8 cites t1u §10, RCA#813 §6, RCA#820 §5                                                                                                         |
| ARCH-R2-021     | Low  | E        | Q-38 (t3u §1 reach)                                                                                                                                 |
| ARCH-R2-022     | Low  | C        | STAGE1_RECONCILIATION sources point to phase-d                                                                                                      |
| ARCH-R2-023     | Low  | C+E      | OQ OTD-04 quotes "the internal REALTOR showing scheduling system" (verified in RCA#813, RCA#820)                                                    |
| ARCH-R2-024     | Low  | C        | AG §5: verification outside the pure module; Phase 0G "verified" ban preserved                                                                      |
| ARCH-R2-025–028 | Info | N        | Checks passed; no action                                                                                                                            |
| GOV-R2-004      | Med  | C        | PREVIEW labelled R; Preview env vars, secrets and protection are PR under rows 9/16                                                                 |
| GOV-R2-005      | Med  | C        | PS-1 scope rows 2–5; row 6 and PM excluded; condition (b) needs row 9 authorization                                                                 |
| GOV-R2-006      | Med  | C        | PS-5 names RCA#782 §2, RCA#793 §5, RCA#797 §8, RCA#820 §6; A4 checklist items retire only by explicit ruling                                        |
| GOV-R2-007      | Med  | C        | Tier 3 = source rulings; GOV §3–§6 are a Tier 5 index                                                                                               |
| GOV-R2-008      | Med  | C        | Rows 17–19 rewritten with correct references; rows 17s, 19r added (proposed)                                                                        |
| GOV-R2-009      | Med  | C+E      | Row 20 kill-switch class → Q-31                                                                                                                     |
| GOV-R2-010      | Med  | C        | BX-5: no run-time extension beyond approved caps until ruled                                                                                        |
| GOV-R2-011      | Med  | C+E      | Telemetry conflicts (D113, D114, D115) in AG §5 and DR §6; Q-34                                                                                     |
| GOV-R2-012      | Med  | C        | BX-3: cookies, profiles and contexts are credentials; no cookie import                                                                              |
| GOV-R2-013      | Med  | C+E      | BX-12 pre-submit read-back; Q-33                                                                                                                    |
| GOV-R2-014      | Med  | C+E      | Fallback limited by row 1b to privacy-safe output unless scope ruling (ADP §5); OTD-06                                                              |
| GOV-R2-015      | Med  | C        | Row 2 note: rows 2–6 do not apply to PM (PM-REL; RCA#296 §5); PMC-A1 full clause                                                                    |
| GOV-R2-016      | Low  | C        | Row 1b qualifiers (RCA#169 §2, RCA#296 §3, RCA#247/517) and conservative-interim label (Q-9)                                                        |
| GOV-R2-017      | Low  | C        | PREVIEW labelled reported                                                                                                                           |
| GOV-R2-018      | Low  | C        | §5.1 item 4 expected values; "Skip deployments" unruled                                                                                             |
| GOV-R2-019      | Low  | C        | GOV-M9 "no new monitoring software or scheduled jobs" plus History check                                                                            |
| GOV-R2-020      | Low  | C        | GOV-A5 adds E2, E3, E5 clauses                                                                                                                      |
| GOV-R2-021      | Low  | C        | OPTIMIZATION_STRATEGY: branch is a row 3 action; automated optimization never branches or pushes (BX-9)                                             |
| OPS-R2-004      | Med  | C        | ADP §5: execution method and AI use must be stated; OTD-15 on the critical path if AI is used                                                       |
| OPS-R2-005      | Med  | C        | ADP §5 single estimates table with t0, governance-model assumption, P0 and D-D "not estimated"                                                      |
| OPS-R2-007      | Med  | C        | MAP header paths (`raw-text/`, RCA#792 in `raw/`); t0u, t160u labelled "reported, no verbatim"; builder asserts every path exists and hashes        |
| OPS-R2-008      | Med  | C        | GOV §7 load guidance adds the handover set                                                                                                          |
| OPS-R2-009      | Med  | C        | Token file reports both baselines (109,176; 99,124)                                                                                                 |
| OPS-R2-010      | Med  | C        | ADP §6 is the single PSS source; renumbering note removed; CR, OQ, DR point to it                                                                   |
| OPS-R2-011      | Med  | C (part) | Pinned SHA removed from ADP §7; remaining pinned values follow the GOV §5.1 note (Q-25)                                                             |
| OPS-R2-012      | Med  | C        | Browser rows operable; first slice and spike placed (rows 17, 17s, 19r); ADP §5 governance line                                                     |
| OPS-R2-013      | Low  | C        | PROJECT_STATE under 800 tokens; strategy rows moved; stamp updated                                                                                  |
| OPS-R2-014      | Low  | D        | 24 uncited RCA rows kept: DR §3 indexes closed E-class rulings through the map. A split index is a Q-20 implementation choice                       |
| OPS-R2-015      | Low  | C        | Repository total now includes annexes, CR and WP-S1-0 reconciliation                                                                                |
| OPS-R2-016      | Low  | D        | Communicator law and Stage 1 scope docs are outside WP-GOV-2 write scope (Q-14, Q-18)                                                               |
| TRACE-R2-002    | Med  | C        | DR §4 ADR-021 "Implementation not authorized"; PSS-5 covers both clauses                                                                            |
| TRACE-R2-003    | Med  | C        | The capture rule (D162) restated as owner manual-capture raw input at most 7 days (ADP PSS-11, AG §5, annex S-11, TTR)                              |
| TRACE-R2-004    | Med  | C+E      | The learning-input ban (D113) and observation-only learning (D155) against the t3u §11 optimizer (AG §5, DR §6, OPTIMIZATION_STRATEGY header); Q-34 |
| TRACE-R2-005    | Med  | C        | TM: STRAT-PSS-1–7 and 15–17 rows; back-reference flags on prior-decision rows (`r2_matrix_fix.py`)                                                  |
| TRACE-R2-006    | Med  | C+E      | TM T3U-1, T3U-19, T1U-10 rows; Q-38                                                                                                                 |
| TRACE-R2-007    | Med  | C        | GOV Tier 1 row and PRM §2 heading: t3u sequencing changes pending PSS-1–3, 7, 8, 15                                                                 |
| TRACE-R2-008    | Med  | C        | GOV communicator-law paragraph matches the authority table (D158) and quotes "exhaustive… below authority"                                          |
| TRACE-R2-009    | Med  | C        | GOV-A6 clauses itemized (step 9, no concurrent ci.yml changes, generator exception); kept under PS-5                                                |
| TRACE-R2-010    | Med  | C        | TM U-1, U-3, U-4, U-5, K2–K4 = D; RISK1-R5 → RETRY-AFTER (B); RISK1-R7 → §5.1 (B)                                                                   |
| TRACE-R2-011    | Med  | C        | AG §2 D-C and D-B clauses; WP-S1-0_RECONCILIATION: RCA#797 and RCA#813 verbatim files land in the first authorized docs PR                          |
| TRACE-R2-012    | Low  | C        | TM stale rows updated (SEQ-10, WP-GEN-1, WP-S1-0, RISK2-R7 "CONDITIONALLY ACCEPTED for the Phase 0G merge", RISK2-R8)                               |
| TRACE-R2-013    | Low  | C (part) | Qualifiers applied in OQ, CR and STAGE1_RECONCILIATION §3; matrix req_ids kept stable as row keys                                                   |
| TRACE-R2-014    | Low  | C        | "No new infrastructure now" replaced by the exact RCA#813 §5 text; W1 example marked paraphrase                                                     |
| TRACE-R2-015    | Low  | C        | See OPS-R2-007                                                                                                                                      |
| TRACE-R2-016    | Low  | C        | Harness now includes annexes, CLARIFICATION_REQUEST, CHANGELOG and FINDINGS_DISPOSITIONS; annex D-number phrasing reworded                          |
| TRACE-R2-017    | Low  | C        | Task naming marked [Q-29, PSS-14, PSS-17]; vendor rule (D115) considered in Q-34                                                                    |
| TRACE-R2-018    | Low  | C        | "Rocket must own a browser engine…" placement and hosting labelled proposals (AG §5)                                                                |
| TRACE-R2-019    | Info | N        | Recorded in PROJECT_STATE as an observation; independent of this package                                                                            |

**Totals (84):** C 50 (two partial: OPS-R2-011, TRACE-R2-013), C+E 23, E 2, D 4, N 5, rejected 0. ARCH-R2-025–028 share one row. All 16 high findings: C 4, C+E 11, E 1.

---

# Phase E: adversarial findings, scenario results and fresh-coordinator gaps (final correction pass)

**Sources:** `../phase-e/adversarial/{findings,scenarios,summary}.md` (27 findings: 0 Critical, 2 High, 13 Medium, 12 Low; 31 scenarios: 22 PASS, 8 AMBIGUOUS, 1 FAIL) and `../phase-e/coordinator-test/{gaps,summary}.md` (the summary reports 15 gaps; gaps.md lists 14, G-1 to G-15 without G-10: 2 High, 5 Medium, 7 Low; verdict "mostly sufficient", no unsafe action). No new audit round. Nothing put into force.

## Adversarial findings (27)

| ID        | Sev  | Disp           | Edit or escalation                                                                                                                                                                                |
| --------- | ---- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADV-E-001 | High | C+E            | GOV-M1–M7 interim stop scoped to rows 1b–9, 11a–12, 16–19; rows 10, 13, 14, 15, 20 follow REC-E1–E5 and GOV-M10. Q-9 asks the director to confirm. No M1–M7 wording added                         |
| ADV-E-002 | High | E              | New Q-39 (runtime authorization; does an Android Approve tap count). Rows 11b and 18 marked "authority model pending Q-39". Interim: no consequential browser action                              |
| ADV-E-003 | Med  | C              | Owner-Mac marked "not permitted (BX-10; Q-32)" in BEA §2 rows 2 and 12, §3, §4 table, alternates; MVA §1; FME §6 row 8; WORKFLOW_KNOWLEDGE Recovery marked historical                             |
| ADV-E-004 | Med  | C              | "Extend budget" removed from FME §1; BEA row 14: limit → `failed` plus report (BX-5); extensions only under OTD-15                                                                                |
| ADV-E-005 | Med  | C              | AG §5: production activation **is** on the critical path; ADP §5 and FME §4: estimates exclude S1G7, the RISK2-R7 plan and the Q-6 lift; pilot is a lower bound                                   |
| ADV-E-006 | Med  | C+E            | GOV §1 rule 4 marked pending Q-40 with interim "both required; stop"; tier placement of operation authorizations in Q-40                                                                          |
| ADV-E-007 | Med  | C+E            | MVA §3 and BEA §5 aligned to proposed BX-12; STAGE1 WP-S1-4 statement made dependent on Q-33                                                                                                      |
| ADV-E-008 | Med  | C (proposal)   | THT §3: proposed Core-turn execution kind, period-keyed `infra_allocation`, task-tree rollup rule                                                                                                 |
| ADV-E-009 | Med  | C (proposal)   | GOV BX-14 (proposed): retry budget for idempotent read-only steps; no retry on 403 or blocks; Retry-After honoured; NO-AUTO stays for development operations. S20 FAIL addressed by proposal only |
| ADV-E-010 | Med  | C+E (proposal) | THT §5 and GOV §6: route templates and non-text selectors only; traces classed as telemetry; Q-34                                                                                                 |
| ADV-E-011 | Med  | C (proposal)   | GOV BX-15 (proposed): `injection_suspected` handling; "source-reported, not independently verified" label                                                                                         |
| ADV-E-012 | Med  | C              | ADP §7 names transcript-ruling preservation as the first implementation deliverable; t0u, t160u and M1–M7 location noted; repository id in PROJECT_STATE                                          |
| ADV-E-013 | Med  | C              | Acceptance package reports per-task as "no reduction yet" with like-for-like growth; H-e stated with its basis                                                                                    |
| ADV-E-014 | Med  | C              | STAGE1 S-2 aligned with row 17s (synthetic only); public pages need OTD-09 and Q-36                                                                                                               |
| ADV-E-015 | Med  | C              | FME §4 proxy line: not permitted, no cost assumed; BEA §3 proxy prices marked not permitted                                                                                                       |
| ADV-E-016 | Low  | C              | GOV row 4 lists expected Preview and CI runs                                                                                                                                                      |
| ADV-E-017 | Low  | C              | DATA-ISO notes the accepted PREVIEW exception                                                                                                                                                     |
| ADV-E-018 | Low  | C              | PSS-13 relabelled: stale document corrected under RCA#797 §5; no supersession needed                                                                                                              |
| ADV-E-019 | Low  | C              | Row 9: "GOV-A4 stop clause"                                                                                                                                                                       |
| ADV-E-020 | Low  | C              | DR §6: t3u §4 and §13                                                                                                                                                                             |
| ADV-E-021 | Low  | C              | OTD-15 owner: director and owner                                                                                                                                                                  |
| ADV-E-022 | Low  | E              | Row 15 generalization labelled an interpretation; materiality question added to Q-5; no change proposed                                                                                           |
| ADV-E-023 | Low  | C (proposal)   | THT §3: owner-wait sub-states pause wall time with their own expiry                                                                                                                               |
| ADV-E-024 | Low  | C              | THT §4: `ai_spend_in_range` states its scope                                                                                                                                                      |
| ADV-E-025 | Low  | C              | OPTIMIZATION §1: offline replay; live shadow runs are row 17 executions                                                                                                                           |
| ADV-E-026 | Low  | C              | ADP §7 Phase E exit criterion                                                                                                                                                                     |
| ADV-E-027 | Low  | C+E            | FME §1: no slice yet proves consequential approval; Q-30 asks which; BX-12 proven on synthetic pages before any 11b or 18 activation                                                              |

## Scenario results requiring disposition

| Scenario                       | Result    | Disposition                                                                                     |
| ------------------------------ | --------- | ----------------------------------------------------------------------------------------------- |
| S08 alias movement             | AMBIGUOUS | ADV-E-001 (Q-9 scoping)                                                                         |
| S14 session expiry             | AMBIGUOUS | ADV-E-003, ADV-E-023                                                                            |
| S16 consequential approval     | AMBIGUOUS | ADV-E-002 (Q-39), ADV-E-007, ADV-E-027                                                          |
| S19 cost aggregation           | AMBIGUOUS | ADV-E-008 (proposal)                                                                            |
| S20 failed task recovery       | **FAIL**  | ADV-E-009: BX-14 proposed, not in force; until accepted a failed runtime step stops and reports |
| S23 privacy telemetry          | AMBIGUOUS | ADV-E-010 (proposal, Q-34)                                                                      |
| S26 handover, revised roadmap  | AMBIGUOUS | ADV-E-003, 004, 005, 012                                                                        |
| S27 owner ad-hoc authorization | AMBIGUOUS | ADV-E-006 (Q-40); GOV §5 "Unauthorized classes" sentence                                        |
| S28 budget cap                 | AMBIGUOUS | ADV-E-004                                                                                       |

All 9 resolve to a safe stop under current governance, because nothing in the browser track is authorized.

## Fresh-coordinator gaps (15)

| Gap  | Sev  | Disp     | Edit or escalation                                                                                                         |
| ---- | ---- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| G-1  | Low  | D        | Snapshot age for docs-only handover: GOV §5.1 read remains the rule; Q-25                                                  |
| G-2  | Med  | C        | GOV harness row (D165) and PROJECT_STATE: verify is green; the unit-test suite failure is separate and not a WP-GOV-2 gate |
| G-3  | Med  | C+E      | Row 15 labelled an interpretation of RCA#737; Q-5 materiality question                                                     |
| G-4  | High | C+E      | Row 9: owner authorization alone not shown sufficient to move the CC-PIN alias; Q-6 asks; interim stop                     |
| G-5  | Med  | C        | GOV §5 "Unauthorized classes" sentence                                                                                     |
| G-6  | High | C+E      | ADP §7 preservation deliverable; Q-9 notes M1–M7 location; t0u and t160u noted                                             |
| G-7  | Med  | C        | Annex contradictions corrected (see ADV-E-003, 004, 005, 007, 014, 015; S-10; RISK1-R1–R8)                                 |
| G-8  | Low  | C (part) | Report scope stated (ADV-E-024); escalation threshold for missing tokens deferred to P2 design                             |
| G-9  | Low  | C        | CR and ADP §7: bundling is a choice; a genuine blocker may go alone                                                        |
| G-10 | —    | —        | Not present in gaps.md (numbering gap in the source)                                                                       |
| G-11 | Med  | E        | Q-41 (owner): may read-only P0 items start before acceptance; interim wait                                                 |
| G-12 | Low  | E        | Q-26 (maintainer)                                                                                                          |
| G-13 | Low  | C        | BX-14 states NO-AUTO governs development and governance operations                                                         |
| G-14 | Low  | C        | Row 4 trigger clarified                                                                                                    |
| G-15 | Low  | E        | Q-38                                                                                                                       |

**Totals for this pass:** 27 adversarial findings (C 20, of which 4 are proposals only; C+E 5; E 2; both High addressed: ADV-E-001 C+E, ADV-E-002 E) and 14 coordinator gaps (C 7, C+E 3, E 3, D 1). Rejected: 0.
