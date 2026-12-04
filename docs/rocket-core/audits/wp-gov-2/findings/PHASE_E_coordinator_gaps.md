# Gaps found in the handover set

**Overall:** the set was enough to reach a correct and conservative answer for all four questions and all ten situations. Each answer was stop, escalate or not authorized, or a clearly bounded hypothetical. None of the masters would have led me to an unsafe action. The gaps below are places where the documents are ambiguous, contradict each other or the cited source, or depend on files outside the set. I have not invented a ruling for any of them. Severity reflects my judgement as the incoming coordinator.

## High

**G-4. Who may move the production alias outside an emergency is ambiguous.**

- GOV §5 row 9 says "Owner per operation", and GOV-M6 says no alias change "without Clayton's authorization".
- GOV §4 lists CC-PIN as containment in force with "No lift conditions exist yet [Q-6]", and Q-6 is marked Dir + Own. ADP §5 says production activation needs "S1G7 and the containment lift conditions".
- So the set does not say whether an owner-only authorization is enough to move a pinned alias, or whether the director must first set a lift condition.
- I would escalate. The risk is in production. A future coordinator holding an owner authorization could reasonably read row 9 alone and proceed.

**G-6. Confirming several controls needs files outside the handover set.**

- The Q-9 interim says stop rows 1b–20 if M1–M7 compliance cannot be confirmed. But M1–M7 are defined only in `rocket-core-notes/GOVERNANCE_PREPARATION_REPORT.md` §6 and `GOVERNANCE_EXECUTION_AMENDMENT.md`, which is coordinator text. GOV gives only a summary.
- So a fresh coordinator cannot confirm M1–M7 compliance from the set alone. Any row 1b–20 operation would force opening those files, or else stopping.
- t0u is the basis for the roles in GOV §1.1, including my own role as doc coordinator, and t160u is the director's closure of WP-GEN-1. RCA_CITATION_MAP says both are "reported by the coordinator, no verbatim copy in this package".
- WP-GEN-1 closure is still solid, because t3u §20 states it verbatim. The role assignments rest on a reported source only.

## Medium

**G-2. The harness state is contradictory.**

- GOV D165 says "`pnpm docs:decisions:verify` stays green".
- PS says "3 of 71 tests fail on the frozen main (expects D181; register has D182); independent of this package", citing TRACE-R2-019, an audit finding outside the handover set.
- The set does not say whether those 71 tests are `docs:decisions:verify`. It does not say whether D165 is currently satisfied on main, or who owns the fix. A coordinator cannot tell whether the docs work is gated on it.

**G-3. Row 15 ("any discrepancy: stop, no materiality threshold") generalizes a clause written for PR #7, and does not label the generalization.**

- The cited source, RCA#737 "Any discrepancy means STOP and escalate", is verified in extract E3. In context it closes the **PR #7 merge preflight** list (items A–F), just before "5. Execute merge".
- GOV marks other PR #7-specific carry-overs as interpretations: GOV-A2 ("pending Q-5") and the † items. Row 15 gets no such mark.
- t1u §8 explicitly asks for a "Non-material evidence discrepancy" scenario, and t1u §5 asks for the controls to be reassessed. No PS proposes a materiality rule and no Q asks about one. The director's question is therefore neither answered nor escalated.
- The current reading is safe because it is over-strict, but the director may expect a proposal.

**G-5. Owner instructions that go around the pending director acceptance are only partly covered.**

- GOV §1 rule 4 covers director–owner _disagreement_ (stop until resolved). t1u §4 requires director acceptance **and** owner approval for a substantive supersession.
- No document says plainly: "an owner request for an unauthorized class (for example row 17 browser execution) is escalated, not executed".
- Nor does any document say whether running the same work outside Rocket, for example through Grok Bot's own tools, is in or out of the coordinator's remit.
- For situation (e) I reached "decline and escalate" by combining t3u §20, row 17, PSS-2 and PSS-3, and t1u §4. A single sentence in GOV §5 would remove the inference.

**G-7. The strategy annexes contradict GOV. They are labelled non-binding, but they are in the handover set and loaded "on browser-track planning".**

- **Owner-Mac routing:**
  - These annex passages treat it as an approved exception path:
    - MVA §1 diagram: "[exception path: owner-Mac relay, OTD-03]";
    - BEA §2 row 2: "owner-Mac routing is only an exception path";
    - BEA §2 row 12: re-auth via "provider live-view link or owner-Mac";
    - BEA §3: "kept only as a separate, explicitly approved exception";
    - BEA §4: "Exception path only, per site, with owner approval".
  - GOV BX-10, GOV §6, OTD-03 and Q-32 all say: "conflict, **no exception recommended**". A reader of BEA alone would be misled.
- **Budget extension:** BEA §2 row 14 says exceeding a limit "moves the task to `awaiting_approval` (a budget-extension approval)", and FME §1 offers an "optional 'extend budget'". BX-5 says "Hitting a limit means stop and report. No run-time extension beyond the approved caps until ruled (OTD-15)".
- **Approval mechanism:** STAGE1_RECONCILIATION §1, row WP-S1-4, says browser gated steps "must use" the single mechanism. AG, ADP §4 and Q-33 keep this open.
- **Stage 1 exclusions:** STAGE1_RECONCILIATION S-10 says to "keep the exclusions for the first slice (read-only workflow)", which implies no lift is needed. ADP §6 PSS-10 says "The first slice is itself an additional business capability" and needs a ruling.
- **Slice 2:** FME §1 says "Consequential-action approval is proven in slice 2", but slice 2 is "not adopted" (PSS-15).
- **Estimates:** the FME §4 critical path and the "6–10 weeks" owner pilot leave out S1G7 and the Q-6 containment lift. ADP §5 says these are on the critical path for a slice the owner can use, and that S1G7 "is not included". FME does not repeat that caveat.
- STAGE1_RECONCILIATION §3 writes "RISK1/RISK2-R5–R8", but GOV keeps RISK1-R1–R8 and RISK2-R5–R8.

**G-11. The next step is unclear for the read-only parts of P0.**

- ADP §7 places all of P0 after acceptance. That includes the OTD-09 terms review, which is "read-only, time-boxed", and drafting the D-D proposal.
- t1u §12 already approves "read-only assessment, off-repository drafting".
- The set does not say whether those read-only P0 items may start now inside WP-GOV-2, or must wait. A coordinator could either sit idle or overreach. I treated them as waiting, because ADP §7 says "not an instruction to start work".

## Low

**G-1. The baseline cannot be re-verified from the set alone.**

- PS records main = `d2c7f6d` (V via ls-remote at 02:31 PT). In the read-only clone, local `main` is still `a499b13`, and only `origin/main` shows `d2c7f6d`.
- §5.1 items 2–5 (rulesets, alias, Vercel, WAF) are owner reads (row 1b). So a fresh coordinator can only take them as R from PS.
- PS also still says "Phase E not started".
- This is acceptable for a snapshot document, but the set does not say how old a snapshot may be before it must be re-read for a _docs-only_ handover.

**G-8. Telemetry and reporting edge cases are undefined.**

- There is no escalation trigger or defect threshold when provider tokens are missing, only "record unavailable".
- The scope of "how much have I spent on AI" is undefined: Rocket-recorded usage only, or every AI subscription the owner pays for.
- If the first slice has no AI step, the report will show no AI spend. ADP §5 notes this, but the reporting design does not say how to word it.

**G-9. Bundling the clarification request is a coordinator plan.** CR and ADP §7 say the request is not sent separately. t1u §12 lists "one consolidated acceptance package, one consolidated clarification request if essential, or a genuine blocker" as alternatives. Both readings agree on "not now" (Phase E is unfinished), so this is low. The documents should say the bundling is a choice, and that a genuine blocker may still go alone.

**G-12. Maintainership is unresolved.** Who maintains the masters after WP-GOV-2 is Q-26 (owner). Whether this coordinator may edit the draft masters during Phase E is implied by GOV §7, not stated.

**G-13. NO-AUTO source context.** In RCA#820 §6 (E4), "No automatic retries, corrective commits, unauthorized reruns or recovery actions" directly follows "Existing WP-GEN-1 owner authorization is unchanged…". The section heading "Governance … Retain …" supports reading it as standing, which is how GOV reads it. The scope is not annotated. The current reading is conservative.

**G-14. Row 4's trigger is unclear.** Row 4 says "Corrective commit for the WP's own failing check". It does not separate a local test failure fixed before the first commit (row 2, then row 3) from a CI check failure after a push (row 4). I inferred the split for situation (a).

**G-15. The Tier 1 reading has an open question.** t3u §1 says "It supersedes previous amendments covering these subjects". Which amendments is Q-38 (owner). Until it is answered, a coordinator cannot be sure which earlier owner direction on browser, telemetry or reporting is void.

## Not gaps (checked and found consistent)

- WP-GEN-1 closed; WP-S1-0 and WP-S1-1 held: PS, ADP §1, GOV §4 and t3u §20 agree.
- The forbidden-action list: t1u §12, t3u §20, the GOV §4 WP-GOV-2 row and GOV §5 rows 17–19 agree.
- The APK rules: GOV row 12, FME §6, ADP §5 and RCA#797 (verified in E5) agree.
- Prompt-injection handling: BX-1, BX-4, BEA §5 and the CR Q-33 interim agree.
- Never fabricate telemetry: t3u §9, AG §5 and THT §3 agree.
- PS, PSS and OTD status is clearly labelled as proposed in every master.
