# WP-GOV-2 Phase D: token measurement after revision (cl100k_base)

Method: tiktoken `cl100k_base` on full text with `disallowed_special=()`. Repository files are measured at the clone (`a499b13`). PR #8 (`d2c7f6d`) changed no Markdown, so the counts are identical at the verified main. The sets are the same as in `../phase-a/token_baseline.md`. These are tokenizer counts, **not** Grok billing or context-window figures (t1u §6). The archive (300,405 tokens, 95 files) is preserved and is **never** compared against the new documents alone.

Transcript re-count (OPS-R1-003), from `phase-a/raw-text`: set 2 = 17,062 (baseline 17,062); set 3 = 6,821 (6,821); set 4 = 25,736 (25,736).

| Measure                                                                            |  Before |           After | Change | Composition                                                                                                                                                 |
| ---------------------------------------------------------------------------------- | ------: | --------------: | -----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Six masters (Phase B → Phase D)                                                    |         | 13,304 → 27,774 |        |                                                                                                                                                             |
| Handover annexes (OPEN_QUESTIONS + RCA_CITATION_MAP)                               |         |           7,215 |        |                                                                                                                                                             |
| 2. Active operational: masters alone (operating set)                               |  90,450 |          62,364 | -31.1% | 6 masters + 2 annexes + 4 communicator docs + 2 Stage 1 scope docs                                                                                          |
| 2. Active operational: comparable, repo sources still loaded                       |  90,450 |         107,700 | +19.1% | operating set + MASTER, ADR matrix, decisions/README, ROCKET-DEV, PHASE0C, rocket-core/README, 21 ADRs, 6 ruling files + rulings/README                     |
| 2. Active operational: comparable, repo + transcript sources still loaded          |  90,450 |         124,762 | +37.9% | previous row + the same 15 transcript rulings as before                                                                                                     |
| 3. Typical per-task: masters alone                                                 |  45,571 |          46,511 |  +2.1% | GOVERNANCE + ACTIVE_DEVELOPMENT_PLAN + PROJECT_STATE + ARCHITECTURE_GUIDE + OPEN_QUESTIONS + ENGINEERING_WORKFLOW + REVIEW_CHECKLIST + 2 Stage 1 scope docs |
| 3. Typical per-task: comparable, sources still loaded                              |  45,571 |          70,063 | +53.7% | previous row + MASTER, rocket-core/README, rulings/README, 2 ruling files + the same 6 transcript rulings as before                                         |
| 4. Fresh handover: masters alone                                                   | 109,176 |          62,364 | -42.9% | 6 masters + 2 annexes + 4 communicator docs + 2 Stage 1 scope docs                                                                                          |
| 4. Fresh handover: conservative (+ MASTER, rulings/README)                         | 109,176 |          72,554 | -33.5% |                                                                                                                                                             |
| 4. Fresh handover: conservative + the same 23 transcript rulings                   | 109,176 |          98,290 | -10.0% | previous row + transcripts                                                                                                                                  |
| 4. Fresh handover: comparable, all retained repo + transcript sources still loaded | 109,176 |         133,436 | +22.2% | row 2 comparable (repo) + the same 23 transcript rulings. Deliverables 01-22 excluded: reclassified as non-binding reference (ARCH-R1-011)                  |

**Reading the figures.**

- **Headline (comparable):** these are the rows marked "comparable". Binding text still has to be consulted whenever there is doubt (GOVERNANCE §1 rule 1), so these rows are the honest like-for-like comparison.
- **Masters alone:** these rows hold only if the Phase E fresh-coordinator test shows that a coordinator can act correctly from the operating set alone. Until then they are conditional (OPS-R1-001).
- **New binding text not in the baseline:** owner amendment t3u (3,390 tokens) did not exist when the baseline was taken. It is excluded from the like-for-like rows. A coordinator who must re-read t3u adds 3,390 to any "sources still loaded" row.
- **Strategy outputs:** the eight `strategy/` annexes from the separate workstream are referenced but not counted in any row. They are design inputs, not per-task context. For reference they total 22,525 tokens. A coordinator who loads them adds that figure to any row. The coherence pass re-measured all rows.
- **Why the masters grew** (+14,470 tokens): the drafts restore binding rules the round-1 audits found missing (RISK1-R5–R8, the merge preflight, DELEGATE, READ-ONLY-UI, PM-REL, H1–H7, the class D list, the browser controls) and add the t3u content. This growth was not apportioned by cause. Correctness took priority over size.
- **Per-task result (Phase E, ADV-E-013): no reduction yet.** Masters-alone per-task context is 46,511 against 45,571 (+2.1%); like-for-like it grows (+53.7%). A per-task cut is a post-acceptance target (answered PS/PSS removed, annexes frozen to Tier 7), not an achieved result.
- **Earlier finding (still true):** if the binding sources must still be loaded alongside the masters, active and per-task context **increases** (rows 2 and 3, comparable). The consolidation only reduces context if the masters, the open-questions annex and the citation map are sufficient on their own, and the resolver loads single rulings on demand. Phase E must test that directly.
- **Repository total after implementation:** about 334,717 tokens (archive kept, plus masters and annexes, with OPEN-DECISIONS retired). The total grows. The reduction is in active and handover context only.

## Per-document sizes

- PRODUCT_ROADMAP: 884 → 1,610
- ARCHITECTURE_GUIDE: 1,925 → 4,615
- GOVERNANCE_AND_SECURITY: 4,759 → 11,614
- ACTIVE_DEVELOPMENT_PLAN: 1,408 → 4,800
- DECISION_REGISTER: 3,699 → 4,336
- PROJECT_STATE: 629 → 799
- OPEN_QUESTIONS: 3,341
- RCA_CITATION_MAP: 3,874

## Round-2 handover rows (OPS-R2-001; same definitions as `../phase-c-r2/ops/findings.md`)

Baselines: 109,176 (set 4 as measured in Phase A) and 99,124 (reclassification-neutral: Phase A set 4 without deliverables 01-22, OPS-R2-009).

| Row | Set                                                                                                       |  Tokens | vs 109,176 | vs 99,124 |
| --- | --------------------------------------------------------------------------------------------------------- | ------: | ---------: | --------: |
| H-a | Operating set: 6 masters + OPEN_QUESTIONS + RCA_CITATION_MAP + 4 communicator docs + 2 Stage 1 scope docs |  62,364 |     -42.9% |    -37.1% |
| H-b | + 3 decision annexes (OPEN_TECHNICAL_DECISIONS, STAGE1_RECONCILIATION, FIRST_MILESTONE_AND_ESTIMATES)     |  69,571 |     -36.3% |    -29.8% |
| H-c | + all 8 strategy annexes (instead of 3)                                                                   |  84,889 |     -22.2% |    -14.4% |
| H-d | + CLARIFICATION_REQUEST + WP-S1-0_RECONCILIATION                                                          |  88,189 |     -19.2% |    -11.0% |
| H-e | + t1u + t3u verbatim. **Realistic correct handover before acceptance**                                    |  92,948 |     -14.9% |     -6.2% |
| H-f | + MASTER_ARCHITECTURE + rulings/README                                                                    | 103,138 |      -5.5% |     +4.0% |
| H-g | + the same 23 transcript rulings                                                                          | 128,874 |     +18.0% |    +30.0% |
| H-h | All retained repo + transcripts + annexes + package + t1u/t3u                                             | 164,020 |     +50.2% |    +65.5% |

- **Headline for a browser-first handover:** H-e = 92,948 tokens (-14.9% against 109,176; -6.2% against 99,124). H-a (62,364) is a post-acceptance target only, once the operative annex content has moved into the masters.
- Strategy annexes total 22,525; the three decision annexes 7,207; CLARIFICATION_REQUEST + WP-S1-0_RECONCILIATION 3,300; t1u 1,369; t3u 3,390.
- **Repository total including the t3u deliverables:** about 360,542 tokens (archive kept, masters, handover annexes, strategy annexes, clarification and WP-S1-0 reconciliation; OPEN-DECISIONS retired).

## Strategy annex sizes

- BROWSER_EXECUTION_ASSESSMENT: 3,803
- FIRST_MILESTONE_AND_ESTIMATES: 3,340
- MINIMUM_VIABLE_ARCHITECTURE: 2,141
- OPEN_TECHNICAL_DECISIONS: 1,355
- OPTIMIZATION_STRATEGY: 1,256
- STAGE1_RECONCILIATION: 2,512
- TASK_HISTORY_TELEMETRY_REPORTING: 3,118
- WORKFLOW_KNOWLEDGE: 5,000
