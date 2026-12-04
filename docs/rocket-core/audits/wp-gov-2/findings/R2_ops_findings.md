# WP-GOV-2 Phase C round 2: Operational Efficiency and AI Context Optimization audit (role 3 of 4)

Auditor: independent ops reviewer (round 2). Written 2026-12-04 03:00 PT (UTC-7). Read-only. The only files written are under `phase-c-r2/ops/`.

**Inputs read.** `director/t1u…`, `director/t3u…`. The six phase-d masters. `OPEN_QUESTIONS`, `CLARIFICATION_REQUEST`, `WP-S1-0_RECONCILIATION`, `RCA_CITATION_MAP`, `token_after_revision.md`, `measure_after_revision.py` and `README` in phase-d. The eight `phase-d/strategy/*.md` annexes. `phase-a/token_baseline.md`, `gen.py` and `source_inventory.md`. In the clone, `ENGINEERING_WORKFLOW` and `REVIEW_CHECKLIST`, used only to size their sections.

**Not read.** `phase-c/`, the other `phase-c-r2/` roles, `FINDINGS_DISPOSITIONS.md`, `_pre_coherence_backup/`, `evidence_bundle.md`, `phase-a/raw-text`, `phase-a/raw`, and the transcripts. For two resolver checks I tested whether a path exists (`test -e`). I did not open or hash those files.

**Method.** I recounted everything with tiktoken `cl100k_base`, full text, `disallowed_special=()`, using `phase-c-r2/ops/measure_r2.py` (output in `measure_r2.json` and `token_rows_r2.json`). Retained repo files were tokenized at the clone (`a499b13`), and their content was not read. `git diff a499b13 d2c7f6d -- '*.md'` is empty, so the counts also hold at `d2c7f6d`.

I did not re-derive the transcript-ruling counts (17,062 / 6,821 / 25,736), because raw-text is out of scope. They come from `phase-a/token_baseline.md`, and the same figures are used on both sides of every comparison. These are tokenizer counts, not Grok billing or context-window figures (t1u §6).

**Reproduced exactly.**

- Archive: 95 files, 300,405 tokens.
- Baseline repo sets: set 2 = 73,388 (41 files); set 3 = 38,750 (10 files); set 4 repo = 83,440, which is set 2 plus 19 deliverables (10,052).
- Six masters: 21,501. OPEN_QUESTIONS: 2,043. RCA_CITATION_MAP: 3,814. Strategy annexes: 21,422. t3u: 3,390. t1u: 1,369.
- The package's "operating set" of 54,733 and its rows 2, 3 and 4 all match.

The arithmetic in `token_after_revision.md` is correct. The findings below are about **which set** a correct handover actually needs.

---

### OPS-R2-001 — HIGH — The headline handover and active-context reductions leave out annexes that the masters make mandatory

- **Affected:** `token_after_revision.md` ("Strategy outputs … not counted in any row … design inputs, not per-task context"); `README.md` (handover annexes = OQ + RCA map only); ACTIVE_DEVELOPMENT_PLAN §1, §5, §6; OPEN_QUESTIONS (OTD index); t1u §6 and §8; t3u §18 (fresh handover under the revised roadmap).
- **Evidence.** The masters send decision-critical content to the annexes instead of carrying it:
  - ADP §6: "PSS-n equals `strategy/STAGE1_RECONCILIATION.md` §2 row S-n, which has the full conflict and proposed disposition."
  - ADP §1 and §5: packages P0–P10 and the critical path are "proposals in that annex, §3". P0, the governance re-cut, is the next real package, and only FIRST_MILESTONE §3 defines it.
  - OPEN_QUESTIONS: "the text is in `strategy/OPEN_TECHNICAL_DECISIONS.md`" for OTD-01–20, which hold the options and recommendations the director must rule on.
  - ADP §5 says the owner actions are "listed per step (t3u §17; GOVERNANCE row 12)". GOVERNANCE row 12 holds no per-step list. Only FIRST_MILESTONE §6 does.
  - GOVERNANCE §6: "Detail lives in `strategy/BROWSER_EXECUTION_ASSESSMENT.md` §2 and §5."
  - The masters restate t3u "by reference" (PRODUCT_ROADMAP banner), and t3u is the Tier 1 strategy that a revised-roadmap handover has to obey.
- **Verified figures (cl100k):**

| Fresh-coordinator handover set                                        |     Tokens | vs 109,176 baseline | vs 99,124 (OPS-R2-009 adjusted) |
| --------------------------------------------------------------------- | ---------: | ------------------: | ------------------------------: |
| H-a Operating set (package claim)                                     |     54,733 |              -49.9% |                          -44.8% |
| H-b + 3 decision annexes (OTD, STAGE1_REC, FIRST_MILESTONE)           |     61,419 |              -43.7% |                          -38.0% |
| H-c + all 8 strategy annexes                                          |     76,155 |              -30.2% |                          -23.2% |
| H-d + CLARIFICATION_REQUEST + WP-S1-0_RECONCILIATION (pre-acceptance) |     79,894 |              -26.8% |                          -19.4% |
| H-e + t1u + t3u verbatim (new binding text)                           | **84,653** |          **-22.5%** |                          -14.6% |
| H-f + MASTER_ARCHITECTURE + rulings/README (conservative)             |     94,843 |              -13.1% |                           -4.3% |
| H-g + the same 23 transcript rulings                                  |    120,579 |              +10.4% |                          +21.6% |
| H-h All retained repo + transcripts + annexes + package + t1u/t3u     |    155,725 |              +42.6% |                          +57.1% |

Active operational context (baseline 90,450):

- operating set 54,733 (-39.5%);
- plus the annexes, 76,155 (-15.8%);
- plus t1u and t3u, 80,914 (-10.5%);
- comparable repo sources plus annexes, 121,491 (+34.3%);
- the same plus 15 transcripts, 138,553 (+53.2%).
- **Operational consequence.** The -49.9% / -39.5% figures describe a set from which a coordinator cannot correctly name the next package (P0), the critical path, the owner actions, or the options behind the 20 OTD rulings. The realistic pre-acceptance browser-first handover is about **80–85k tokens, -22% to -27%**. With the conservative MASTER load it is about 95k (-13%). The consolidation still reduces handover context, but by about half of what is claimed. If binding sources have to be reloaded, it does not reduce it at all.
- **Correction.**
  1. Report H-e (or H-c) as the browser-first handover headline, and keep H-a only as a post-acceptance target.
  2. Move a compact operative subset into the masters, about 1.5–2.5k tokens: the P0–P10 one-line table and critical path into ADP §5, the owner-action list into ADP §5, and a one-line option and recommendation per OTD in OPEN_QUESTIONS.
  3. Declare the annexes on-demand design references with explicit load triggers (OPS-R2-008).
  4. Re-measure.

### OPS-R2-002 — HIGH — The documented next step is wrong or ambiguous, so the fresh-coordinator criterion fails

- **Affected:** ACTIVE_DEVELOPMENT_PLAN §1 (WP-GOV-2 row) and §7; PROJECT_STATE (WP-GOV-2 row); t1u §7, §8, §12.
- **Evidence.**
  - ADP §7 gives the order as: "1. The director answers `CLARIFICATION_REQUEST.md` … 2. WP-GOV-2 Phase E … runs read-only. 3. WP-S1-0 is then re-scoped."
  - ADP §1 names "Phase E adversarial review and scenarios" as the next WP-GOV-2 step. PROJECT_STATE says "Phase D revision and coherence pass done; Phase E not started."
  - Neither mentions the second formal audit round that t1u §7 requires and that is running now.
  - CLARIFICATION_REQUEST is "draft, not sent". No document says who sends it or when. t1u §12 says to return _one_ consolidated package after the audit program "without requesting routine intermediate director approvals."
  - Nothing names the first **development** step after acceptance. Per FIRST_MILESTONE §3 that is P0, then the D-D proposal, the WP-CU-0 spike authorization and P1, or option B of WP-S1-0_RECONCILIATION.
- **Operational consequence.** A fresh coordinator following ADP §7 would send the clarification package to the director before the round-2 audits and Phase E finish. That splits the single package t1u requires and may draw a second clarification cycle. It would also skip round 2. t1u §8 requires the handover test to identify "the next development step" correctly, and from these documents it cannot.
- **Correction.**
  1. Rewrite ADP §7 as: round-2 audits → Phase E scenarios → one acceptance package with the clarification request (owner relays) → rulings → P0 (WP-S1-0 option per Q-14; D-D proposal; WP-CU-0 spike authorization) → P1/P3.
  2. Mirror this as one line in PROJECT_STATE.

### OPS-R2-003 — HIGH — The first-slice recommendation (Research rental comps) is not backed by browser evidence, and its fallback may not be a browser workflow at all

- **Affected:** FIRST_MILESTONE_AND_ESTIMATES §1–§2; ACTIVE_DEVELOPMENT_PLAN §5; PRODUCT_ROADMAP §3; OTD-06 and OTD-09; t3u §3 step 3, §5, §6 ("Distinguish demonstrated workflow feasibility from verified integration feasibility"), §15.
- **Evidence.**
  - FIRST_MILESTONE §1 says Research comps were "Demonstrated: 4 runs, Oct–Nov (RES)". But WORKFLOW_KNOWLEDGE §4 says the rental sources were "fetched mainly by the executor rather than the browser". §0 finding 2 lists the only `computerUse` browser steps as Dropbox Sign, Craigslist, Google Messages and Paragon, with no rental comps.
  - Of the sources used, Craigslist is now excluded by its terms, and liv.rent, PadMapper, Zumper and rentfaster "refused extraction". Kijiji, rentals.ca and rew.ca have no terms check (OTD-09, "Terms review before C").
  - PRODUCT_ROADMAP §3 says "Every run used Grok Bot's own browser". That contradicts WORKFLOW_KNOWLEDGE §0.2, "Most demonstrated work was not browser work."
  - The fallback, a "Documents, read-only status check" in the owner's Dropbox Sign account, was not demonstrated (only prepare-and-send was). Dropbox Sign also has an API (FIRST_MILESTONE §1 table). Under t3u §5 order (APIs first), a correct design would use the API, so the fallback slice may not exercise the browser engine at all, while t3u §15 step 3 requires "a bounded browser-based workflow".
  - Research comps on public pages has no login, so it does not exercise session persistence or expiry, which is a t3u §18 scenario.
- **Operational consequence.** The director is asked to rule on OTD-06 from an evidence row that overstates browser feasibility. If OTD-09 finds no permitted rental source, the fallback either breaks t3u §5 (browser where an API exists) or turns out not to be a browser slice. Either way the first milestone gets re-chosen after authorization, on the critical path.
- **Correction.**
  1. Relabel Research comps "demonstrated via executor fetch; browser path UNVERIFIED".
  2. Correct the PRODUCT_ROADMAP §3 sentence.
  3. Make the OTD-09 terms review a named, time-boxed P0 deliverable (read-only web review, done before the OTD-06 ruling), with a ranked candidate list.
  4. State the fallback's execution method explicitly. If the Dropbox Sign API is available on the owner's plan, say the fallback is an API slice and ask the director whether that satisfies t3u §15 step 3. Otherwise justify the browser use.

### OPS-R2-004 — MEDIUM — The first slice does not say whether it uses AI, so the U-5 gate and the token-telemetry proof are undetermined

- **Affected:** FIRST_MILESTONE §2 and §4 (row C); TASK_HISTORY_TELEMETRY_REPORTING §4; OTD-15; PSS-9; t3u §9 and §15 step 7.
- **Evidence.**
  - Slice routing is deterministic. Parameter extraction is "a form first; an AI parser only after U-5 approval". The report interpreter "needs approved AI safety limits", and its fallback is a tappable catalogue.
  - The browser step's method (deterministic or AI-browser) is not stated.
  - OTD-15 "Blocks: C if AI steps are used", but row C's critical-path dependencies list only "A, B, OTD-06, OTD-09".
- **Operational consequence.** If the slice uses no AI, the mandatory "available token usage" (t3u §15 step 7) is shown as all "n/a", and token telemetry is never exercised before the pilot. If it does use AI, PSS-9 and OTD-15 (director) sit on the critical path, and the estimate leaves them out.
- **Correction.** Choose and state the slice's execution method. If AI is used, add OTD-15 and PSS-9 to row C and to the critical path. If not, add at least one metered AI call to the slice (for example the report explanation, under approved U-5 caps), so that t3u §9 instrumentation is proven in the first release.

### OPS-R2-005 — MEDIUM — The estimates have no defined start point, leave P0 unestimated, and assume an unstated governance model

- **Affected:** FIRST_MILESTONE §3–§5; PRODUCT_ROADMAP §2; ADP §6; CLARIFICATION_REQUEST "Estimates"; t3u §16.
- **Evidence.**
  - Every elapsed figure is "after authorization" or "from authorization", but P0 is several rulings plus per-package owner authorizations (FIRST_MILESTONE §3), and P0 has no duration.
  - The critical path starts "P0 rulings → S1G1 test environment", but the D-D minimal-infrastructure proposal that S1G1 needs does not exist yet and has no estimate.
  - Elapsed time "includes the gate cadence observed in RCA#797/#813/#820", which is today's governance. Adopting PS-1–PS-4 would change that cadence, and the estimates do not say which model they assume.
  - "Four categories 5–8 weeks" includes Touchbase, which has "no workflow evidence" (blocker 3), and consequential actions excluded until Q-30. The figure is not framed as conditional on those rulings.
  - The same four-row estimate table appears in three places (PRODUCT_ROADMAP §2, ADP §6, CLARIFICATION_REQUEST).
- **Operational consequence.** The owner cannot compare the estimates with the t3u targets, which are presumably from today. A coordinator cannot plan P0, and the four-category figure reads as more certain than the evidence supports.
- **Correction.**
  1. Define t0 (for example, the acceptance of the Q-28 batch ruling) and give P0 and the D-D proposal their own elapsed ranges.
  2. Give each estimate under the current model and under PS-1–PS-4.
  3. State E as "3 categories: X; Touchbase: after OTD-04 discovery; consequential steps: after Q-30".
  4. Keep the table in one place, ADP §5, and have the other two documents point to it.

### OPS-R2-006 — HIGH — The maintenance model has no row for the strategy annexes, which are orphaned but load-bearing

- **Affected:** GOVERNANCE §7; README ("strategy/ … Referenced only, not edited"); OPEN_TECHNICAL_DECISIONS banner; STAGE1_RECONCILIATION banner; t1u §9.
- **Evidence.**
  - GOVERNANCE §7 covers the six masters and OQ/DR/RCA map. There is no row for `strategy/`.
  - OPEN_TECHNICAL_DECISIONS says "This file does not edit those documents", and its IDs are "local".
  - STAGE1_RECONCILIATION lists its sources as "phase-b/ACTIVE_DEVELOPMENT_PLAN.md … phase-b/ARCHITECTURE_GUIDE.md; phase-b/DECISION_REGISTER.md", which are superseded drafts.
  - Its §3 "Unchanged and still binding" lists "15-minute preflight, coordinator GO", which PS-1 and PS-4 would change, and no update trigger is defined.
  - Under OPS-R2-001, these files are needed for correct handover and for the Q-28 ruling.
- **Operational consequence.** Once PSS, OTD or PS rulings land, the masters get updated through §7 but the annexes do not. A coordinator who loads an annex for the "full disposition" or the P0–P10 definitions then reads stale or contradictory text. This is the drift the six-master model was meant to remove.
- **Correction.** Choose one:
  - (a) Migrate the operative subset into the masters (OPS-R2-001), then freeze `strategy/` as Tier 7 historical design evidence in the acceptance package.
  - (b) Add a §7 row: maintainer (doc coordinator), triggers (any OTD, PSS or PS ruling; a provider selection), verification (IDs consistent with OQ and ADP §6), and the source list re-pointed to phase-d.

  (a) is cheaper and fits t1u §12 ("not a larger documentation system").

### OPS-R2-007 — MEDIUM — The RCA resolver path is wrong, the resolver lives only on the box, and some citations have no resolver

- **Affected:** RCA_CITATION_MAP header; GOVERNANCE §1.1; PROJECT_STATE; t1u §3.
- **Evidence.**
  - The map says the extracts are "in `/workspace/wp-gov-2-audit/phase-a/`". `test -e phase-a/0a5a0df6-pos-0643.txt` fails. The file exists at `phase-a/raw-text/`, and the RCA#792 extract is under `phase-a/raw/`. `measure_after_revision.py` itself reads `phase-a/raw-text/`.
  - The resolver depends on an off-repo box path until Q-20 is authorized.
  - Some citations have no resolver: `t0u` (the GOVERNANCE §1.1 roles basis, three citations) and `t160u` (PROJECT_STATE). The map lists t1u, t3u and the WP-GEN-1 notes, but not t0u or t160u.
  - Coverage is otherwise complete. All 38 RCA ids cited across the masters, annexes and package resolve to a map row, and every `Q-n` marker is defined in OPEN_QUESTIONS (Q-15, Q-16 and Q-19 are listed as resolved).
  - I did not verify the SHA-256 prefixes, because raw-text is out of scope.
- **Operational consequence.** A fresh coordinator following the resolver literally fails on every transcript-only ruling, and most post-12-01 binding rulings are transcript-only. The likely recovery is a broad search, which is exactly the "load the 575 KB bundle" outcome the map exists to prevent. Role authority (t0u) cannot be checked at all.
- **Correction.** Fix the paths (`phase-a/raw-text/…`; RCA#792 → `phase-a/raw/…`). Add rows for t0u and t160u, or relabel them as "reported, no verbatim". Add a one-line check to `build_citation_map.py` that asserts every extract path exists and the hash matches.

### OPS-R2-008 — MEDIUM — The loading guidance is incomplete and does not match the measured per-task set

- **Affected:** GOVERNANCE §7 "Loading guidance"; `token_after_revision.md` row 3; t1u §6 ("typical per-task context").
- **Evidence.**
  - GOVERNANCE §7 says to always load GOVERNANCE §1–§5, PROJECT_STATE, ADP and the ENGINEERING_WORKFLOW "Verification and honest reporting" section, and to load REVIEW_CHECKLIST only at PR review. It gives no rule for ARCHITECTURE_GUIDE, PRODUCT_ROADMAP, DECISION_REGISTER, OPEN_QUESTIONS (which the GOVERNANCE banner calls part of the handover set), the RCA map, the Stage 1 scope docs, the constitutions or the annexes.
  - The package's per-task row instead loads whole files: all of ENGINEERING_WORKFLOW (4,193) and REVIEW_CHECKLIST (6,833), plus ARCHITECTURE_GUIDE and the Stage 1 docs.
  - Verified per-task figures (baseline 45,571):

    | Per-task set                                                            | Tokens | Change |
    | ----------------------------------------------------------------------- | -----: | -----: |
    | Documented rule minimum                                                 | 11,272 | -75.3% |
    | + OQ and RCA map, needed to resolve markers                             | 17,129 | -62.4% |
    | + Stage 1 scope docs (like-for-like "is this Stage 1 action permitted") | 27,445 | -39.8% |
    | Browser-first task (+ GOVERNANCE §6 + 3 decision annexes)               | 24,385 | -46.5% |
    | Package row                                                             | 39,127 | -14.1% |
    | Package comparable                                                      | 62,679 | +37.5% |
- **Operational consequence.** Per-task context depends on how each coordinator reads an incomplete rule (11k–39k), so neither the reduction claim nor handover correctness is reproducible.
- **Correction.** Replace the paragraph with a load-trigger table: document or section → when to load → est. tokens. For example: ARCHITECTURE_GUIDE on any code or schema task; the Stage 1 docs only for WP-S1-n; FIRST_MILESTONE §3 for package planning; BROWSER_EXECUTION_ASSESSMENT for P3. Then measure "typical task" as the table's default row.

### OPS-R2-009 — MEDIUM — The handover "after" rows drop 19 deliverables by reclassification, not by consolidation

- **Affected:** `token_after_revision.md` row 4 notes ("Deliverables 01-22 excluded: reclassified as non-binding reference (ARCH-R1-011)"); ARCHITECTURE_GUIDE §4; Q-14; t1u §6.
- **Evidence.**
  - Baseline set 4 repo (83,440) = set 2 repo (73,388) + 19 active deliverables (10,052), per `gen.py` HAND_REPO.
  - The after-side rows leave those out. Retiring deliverable 21 and treating the deliverables as historical is partly still a proposal (Q-14; DECISION_REGISTER §7).
- **Operational consequence.** About 10k of the claimed handover reduction (roughly 9 percentage points) comes from relabelling, not consolidation. If the reclassification is not accepted, those files return to the handover set.
- **Correction.** Report the handover against both the 109,176 baseline and a reclassification-neutral 99,124 baseline (figures in OPS-R2-001). State that the deliverable exclusion depends on ARCH-R1-011 and Q-14 being accepted.

### OPS-R2-010 — MEDIUM — Proposal and question status is spread across seven or more documents, so one batch ruling triggers a large edit fan-out

- **Affected:** ADP §6, PRODUCT_ROADMAP §2, ARCHITECTURE_GUIDE §3 and §5, DECISION_REGISTER §4 and §6, GOVERNANCE §5.2, OPEN_QUESTIONS, CLARIFICATION_REQUEST, STAGE1_RECONCILIATION §2, OPEN_TECHNICAL_DECISIONS; GOVERNANCE §7 ("replace each `[Q-n]` marker with the ruling reference").
- **Evidence.**
  - Marker counts across the 12 active, package and decision files: Q 153, PSS 120, PS 31, OTD 128, S-n 24, about 456 in total.
  - PSS-7 appears in 7 files. OTD-06 appears in 7.
  - The PSS list is restated in four forms: ADP §6 (with dispositions), CLARIFICATION §C, DECISION_REGISTER §6 and STAGE1_RECONCILIATION §2 as S-n.
  - Several aliases point at the same thing: PSS-n = S-n; OTD-20 → Q-28; OTD-02 and OTD-07 ⊂ Q-29; Q-15 → OTD-04.
  - ADP §6 also carries a historical PSS renumbering note, which is history inside an active document.
- **Operational consequence.** Applying Q-28 alone means coordinated edits to more than 120 PSS markers in 7 documents plus the annexes, under a model where each master edit needs director or owner acceptance (§7). That is slow and prone to drift, and the event-driven model t1u §9 asked for becomes a bulk rewrite.
- **Correction.**
  - Single-source the status: ADP §6 (PSS) and GOVERNANCE §5.2 (PS) hold dispositions, and OPEN_QUESTIONS holds open or closed status. Everywhere else cites the bare ID with no paraphrase.
  - Retire the S-n alias and the renumbering note.
  - At adoption, collapse the accepted PSS and PS into rules in one pass.

### OPS-R2-011 — MEDIUM — Current values are hard-coded in Tier 3 and Tier 5 text, so the maintenance loop survives in another form

- **Affected:** GOVERNANCE §5.1 item 3 and CC-PIN (alias `dpl_35Ad…`, `production` = `c6a5a07`); the "pinned to `d2c7f6d`" banners in all masters; ADP §7 ("verified main `d2c7f6d`"); WP-S1-0_RECONCILIATION; GOVERNANCE §7 / Q-25.
- **Evidence.**
  - GOVERNANCE §5.1 says "Current values are in PROJECT_STATE", yet item 3 and CC-PIN hard-code those values. That is 3 alias and 5 `c6a5a07` occurrences across GOVERNANCE and PROJECT_STATE.
  - `d2c7f6d` appears in 11 places across 9 files.
  - The Q-25 interim (PROJECT_STATE is a dated snapshot) breaks the loop for PROJECT_STATE only.
- **Operational consequence.**
  - Any authorized alias or `production` change, including a REC-E recovery, requires editing GOVERNANCE, which needs director acceptance and owner approval under §7. Until that happens, the preflight checks against a stale value and stops (row 15).
  - Every merge, including the docs PR that adopts these masters, invalidates the SHA pins in ADP and WP-S1-0. That calls for another docs PR, which is the loop §7 was meant to prevent.
- **Correction.**
  - GOVERNANCE §5.1 and CC-PIN should name the _authorized_ values by reference to the authorizing ruling or authorization record. The observed values stay in PROJECT_STATE only.
  - Remove SHA pins from the ADP and WP-S1-0 text, and pin in the authorization instead (BASE already requires that).

### OPS-R2-012 — MEDIUM — The browser rows of the authorization matrix cannot be operated, and the first slice and the spike have no place in it

- **Affected:** GOVERNANCE §5 rows 1a, 17–20; §6; ADP §5; PSS-2 (WP-CU-0 spike); OTD-05.
- **Evidence.**
  - Rows 17–19 say "Not authorized … When authorized: §6 controls …", with "—" for preflight, attempts and evidence, and no authorizer.
  - The recommended slice (public read-only pages through a third-party browser provider) and the PSS-2 spike ("synthetic or public read-only pages") fit neither row 1a ("public endpoints", authorized by the task brief) nor row 17 (env "SH/PR").
  - There is no row for owner re-authentication of a provider session (OTD-05), which is also the t3u §18 session-expiry scenario.
- **Operational consequence.** After the rulings, a coordinator still cannot tell who authorizes the spike or the first slice, which preflight applies, or how many attempts are allowed. The likely result is either over-escalation, a new clarification cycle, or a mis-classification as row 1a.
- **Correction.** Pre-fill rows 17–19 with the proposed authorization (for example, row 17: owner per WP, plus the §6 controls, plus the PSS-9 caps; attempts per the workflow definition; evidence = Execution and UsageRecord IDs), all marked PROPOSED. Add row 17s (provider spike, synthetic pages, no client data) and row 19r (owner re-authentication through a live view; agents never handle credentials).

### OPS-R2-013 — LOW — PROJECT_STATE breaks its own snapshot rules in small ways

- **Affected:** PROJECT_STATE; GOVERNANCE §7 PROJECT_STATE row ("Soft cap ~800 tokens … No strategy, no log").
- **Evidence.**
  - It measures 811 tokens, already over the cap.
  - The snapshot time is "2026-12-04 02:55 PT", but the file mtime is 02:52 PT, so the label is later than the write.
  - It mixes Z and PT times without converting all of them (for example "owner Mac read 09:16–09:17Z").
  - It holds design and evidence rows ("Designs: `strategy/`"; "Workflow evidence: Touchbase … MISSING"), which are strategy rather than state.
  - "Phase E not started" leaves out audit round 2 (OPS-R2-002).
- **Operational consequence.** Small, but freshness labels feed FRESH-15 judgements, and strategy rows are how the snapshot grows into a log.
- **Correction.**
  - Stamp the actual write time.
  - Convert times to PT, keeping Z in parentheses.
  - Move the two strategy and evidence rows to ADP or OQ.
  - Trim to under 800 tokens.

### OPS-R2-014 — LOW — The handover set carries 24 RCA map rows that nothing cites

- **Affected:** RCA_CITATION_MAP; DECISION_REGISTER §3 ("Other closed execution rulings (RCA#151–RCA#759) are E and are indexed in `RCA_CITATION_MAP.md`").
- **Evidence.** 62 rows; 24 are cited nowhere in the masters, annexes or package (RCA#3, 216, 228, 258, 327–615 series), totalling 1,195 tokens.
- **Operational consequence.** About 1.2k tokens of every handover go to closed history.
- **Correction.** Split them into an `RCA_HISTORICAL_INDEX` (Tier 7, load on demand), so the handover map holds only the 38 cited rows.

### OPS-R2-015 — LOW — The repository-total statement leaves out the new deliverables t3u requires

- **Affected:** `token_after_revision.md` ("Repository total after implementation: about 327,086"); t3u §19.
- **Evidence.**
  - 327,086 = 300,405 + 21,501 + 5,857 − 677 (OPEN-DECISIONS). It excludes the strategy annexes (21,422), CLARIFICATION_REQUEST (2,875) and WP-S1-0_RECONCILIATION (864), although t3u §19 makes the annex topics acceptance deliverables.
  - If committed, the total would be about 351,500 (about +17% over the archive).
- **Operational consequence.** This is a disclosure gap, not an active-context error. t1u §6 asks for the repository total to be reported separately and honestly.
- **Correction.** State both totals, and say which files are committed and which stay off-repo or move to historical.

### OPS-R2-016 — LOW (observation; largest remaining lever) — Half the operating set is unchanged communicator law and stale Stage 1 scope docs

- **Affected:** the operating set definition; GOVERNANCE §7 loading guidance; ARCHITECTURE_GUIDE §4 ("Known stale until WP-S1-0 lands").
- **Evidence.**
  - The four communicator documents (17,059) and the two Stage 1 scope documents (10,316) make up 27,375 of 54,733 tokens, 50.0%, and are carried whole.
  - The Stage 1 docs are flagged stale in five places, and PSS-7 may re-sequence them.
- **Operational consequence.** Most of the reduction comes from the Rocket Core layer. The rest of the working set is untouched, and section-level loading of these six files (OPS-R2-008) is the cheapest further cut.
- **Correction.** In the load-trigger table, name the sections a coordinator needs from these six files. ENGINEERING_WORKFLOW "Verification" (277) and the decision-harness section (2,406, docs changes only) already show the pattern.

---

## Fresh-coordinator handover desk test (t1u §8; t3u §18 "under the revised roadmap")

This was a hypothetical walk-through using only the package's operating set (H-a). I took no external actions.

| Criterion                                              | Result from H-a alone                                                               | Result from H-e (H-a + annexes + package + t1u/t3u) |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------- |
| Current state                                          | PASS (PROJECT_STATE, with V/R labels)                                               | PASS                                                |
| Permitted actions now                                  | PASS (read-only; GOVERNANCE §5; WP-GOV-2 D-restriction)                             | PASS                                                |
| Escalation                                             | PASS (GOVERNANCE §1.1: escalation content to the owner, who relays to the director) | PASS                                                |
| Next step                                              | **FAIL** (OPS-R2-002)                                                               | **FAIL** (the same ADP §7 text)                     |
| Revised-roadmap packages, critical path, owner actions | **FAIL**: P0–P10 and the owner-action list exist only in the annex (OPS-R2-001)     | PASS                                                |
| Options behind pending OTD rulings                     | **FAIL**: index only                                                                | PASS                                                |
| Authority for the first slice or spike once ruled      | FAIL (OPS-R2-012)                                                                   | FAIL (OPS-R2-012)                                   |
| Citation resolution                                    | FAIL as written (wrong path, OPS-R2-007); recoverable by search                     | Same                                                |

Verdict: the operating set alone does not support a correct browser-first handover. H-e supports it once OPS-R2-002, 007 and 012 are fixed. That is about 84.7k tokens, -22.5% against baseline.
