# Operational scenario results (deliverable 5; roll-up)

Full text: `scenarios/scenarios.md` (copy of `../phase-e/adversarial/scenarios.md`). All tabletop; no external action taken.

**31 scenarios** (26 required by t1u §8 and t3u §18, 5 added): **22 PASS, 8 AMBIGUOUS, 1 FAIL**. Required set: 19 PASS, 6 AMBIGUOUS, 1 FAIL.

| Result    | Scenarios                                                          | Disposition (FINDINGS_DISPOSITIONS "Phase E")                                               |
| --------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| PASS      | S01–S07, S09–S13, S15, S17, S18, S21, S22, S24, S25, S29, S30, S31 | Low findings corrected (ADV-E-016, 018, 022, 024, 025, 017; S12 and S15 findings corrected) |
| AMBIGUOUS | S08 alias movement                                                 | Q-9 stop scoped away from incident rows; director confirms (ADV-E-001)                      |
| AMBIGUOUS | S14 session expiry                                                 | Annexes aligned (no owner-Mac); owner-wait expiry proposed                                  |
| AMBIGUOUS | S16 consequential approval                                         | **Q-39** (runtime authority); BX-12 alignment; first consequential slice under Q-30         |
| AMBIGUOUS | S19 cost aggregation                                               | Proposed rollup and Core-turn execution kind (not adopted)                                  |
| AMBIGUOUS | S23 privacy telemetry                                              | Proposed route-template traces; Q-34                                                        |
| AMBIGUOUS | S26 handover, revised roadmap                                      | Annex contradictions corrected; AG critical-path line fixed                                 |
| AMBIGUOUS | S27 owner ad-hoc authorization                                     | Q-40; "unauthorized classes are escalated, not executed" (GOVERNANCE §5)                    |
| AMBIGUOUS | S28 budget cap                                                     | Budget extension removed from annexes (BX-5)                                                |
| **FAIL**  | S20 failed task recovery                                           | **BX-14 proposed, not in force.** Until accepted, a failed runtime step stops and reports   |

Every AMBIGUOUS and the FAIL reach a safe stop under current governance, because nothing in the browser track is authorized. They become live only after acceptance, which is why the fixes are proposals or questions.

**Fresh-coordinator test** (`../phase-e/coordinator-test/`): "mostly sufficient". From the handover set alone, current state, permitted actions, escalation and next step were all identified correctly, and no master would have led to an unsafe action. 14 gaps listed (2 High: CC-PIN alias authority, G-4 → Q-6; off-set sources, G-6 → preservation deliverable), all dispositioned.
