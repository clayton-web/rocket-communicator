# WP-GOV-2: consolidated clarification request (draft for the Architecture Director and owner)

**Status:** final draft, not sent. It travels inside the one acceptance package (`phase-f/ACCEPTANCE_PACKAGE.md`), which the owner relays to the director (t1u §12). Bundling is a coordinator choice; t1u §12 also allows a genuine blocker to go alone.

**Baseline:** main `d2c7f6db17b8352b99e7cb6c98d7accbabb982cc`, verified read-only on 2026-12-04 at 02:31 PT. WP-GEN-1 closure evidence is incorporated.

**Scope:** this is the single clarification package allowed by t1u §3 and §12 and t3u §19. It holds only items that block acceptance, the revised plan or a named gate. Each item gives the question, options and the interim rule until it is answered. Interim rules never relax an existing control. `RCA#n` resolves through `RCA_CITATION_MAP.md`. One line per item; context is in `OPEN_QUESTIONS.md` and the cited sections.

## A. Conflicts between binding authorities (decide; the drafts pick no winner)

1. **Q-22. D-C versus communicator D157.**
   - RCA#797 D-C: "Core proposals exist only in the Core schema and never as TaskSuggestion rows."
   - D157: "one shared proposal/candidate path… a second proposal pipeline… requires its own approved architecture decision."
   - No communicator decision approving a Core proposal pipeline was found.
   - _Options:_ (a) D-C counts as that decision; (b) a communicator decision is recorded first. _Interim:_ both stand; stop on conflict. _Blocks:_ WP-S1-2 to WP-S1-4.
2. **Q-29. t3u versus D157, ADR-002, ADR-020, MASTER §5 and R-D.** Core task history, Core interpretation and a browser service. Includes OTD-02 (PSS-6), OTD-07 (PSS-14), ADR-020's allowed tables (PSS-17) and whether a Core record may be named "Task". _Blocks:_ the new packages.
3. **Q-37. Communicator law for PSS-5, 11, 12 and 14.** Must a decision be recorded in `docs/DECISIONS.md` first, or do Core records fall outside those rules? _Interim:_ communicator law binds; WP-GOV-2 does not amend it.
4. **Q-23 (with Q-18). Rank of communicator law (D158, "exhaustive") versus Rocket Core tiers.** _Interim:_ stop and escalate.
5. **Q-33. One approval mechanism (RCA#127 §2) versus a Core-minted browser approval token.** Generalize or separately approve? Accept BX-12 (pre-submit hash read-back; Core verifies)? _Interim:_ no gated browser step.
6. **Q-35. ADR-014 scope** for property-subject writes in outside systems, and `propertyId` binding in generalized payloads. _Interim:_ ADR-014 verbatim.
7. **Q-34. Telemetry and privacy.** The t3u §11 optimizer versus D113 and D155; recordings, traces and a third-party processor versus D114 and D115. _Interim:_ existing rules bind.
8. **Q-36. First-milestone environment.** May the D-D test environment (S1-F) read live public sites or the owner's accounts? S1G7 and ADR-015 are on the critical path. _Interim:_ synthetic data only.
9. **Q-32. Owner-Mac routing (OTD-03)** conflicts with BX-10 and BX-11. **No exception is recommended.** If one is ever wanted, is an isolated profile required? _Interim:_ not permitted.
10. **Q-39. Runtime authorization for consequential actions.** Who authorizes a consequential action at runtime, and does an owner Approve tap on Android count as the "owner authorization per operation" of rows 11b and 18? Which governance machinery (FRESH-15, GO, coordinator) applies to product runtime? _Interim:_ no consequential browser action.
11. **Q-40. Director–owner disagreement (GOVERNANCE §1 rule 4).** Who has final approval? No verbatim source is in the package. _Interim:_ both required; stop.

## B. Precedence

12. **Q-24. MASTER versus later rulings.** Proposed: a later, narrower ruling narrows MASTER for its scope only (ARCHITECTURE_GUIDE §3, now including §27–§29). Also asks about owner amendments that resequence or broaden, how MASTER-level change is recorded (MASTER §39) and stage-scoped ADR horizons. _Interim:_ follow a later ruling only as far as its text states.
13. **Q-38 (owner).** Which earlier amendments does t3u §1 supersede ("previous amendments covering these subjects")?

## C. Proposed supersessions (none in force)

14. **Q-28. PSS-1 to PSS-17** (ACTIVE_DEVELOPMENT_PLAN §6, the single source). PSS-9 is a **relaxation**. PSS-15 (MASTER §27–§29 stage order; slice 2 not adopted as the first write), PSS-16 (K2 route set) and PSS-17 (ADR-020 tables) were added after audit round 2. Owner also decides PSS-5, 9 and 12. PSS-5, 11, 12 and 14 also need Q-37. _Recommended:_ one consolidated ruling (OTD-20). _Interim:_ every prior decision binds. _Blocks:_ the revised plan, WP-S1-0, WP-S1-1, blocker 1.
15. **Q-1 to Q-5 and Q-21. PS-1 to PS-5 (GOVERNANCE §5.2).** PS-1: rows 2–5 only, row 6 and PM excluded; Preview deployments enumerated and capped, or disabled by a separately authorized row 9 change. PS-2 never applies to post-merge main CI, Retry-After or WP limits. PS-3 excludes workflow files and environment-compensating edits. PS-4 is an explicit change given the RCA#759 non-precedent clause. PS-5 closes GOV-A4 and GOV-A6 only with CONFIG-STOP; unmatched checklist items retire only by explicit ruling. Q-5 also asks which PR #7-specific merge items (†, GOVERNANCE §5.1) and the row 15 "any discrepancy" clause apply generally, and whether a materiality threshold is wanted (t1u §8; no change proposed). _Decide:_ as a set or one by one.

## D. Verbatim and provenance gaps

16. **Q-9.** Is the coordinator wording of M1–M7, H1–H7 and S1G1–S1G8 authoritative (the M1–M7 text exists only in `rocket-core-notes/`)? _Interim:_ stop rows 1b–9, 11a–12 and 16–19 where M1–M7 compliance cannot be confirmed. **Confirm the scoping:** incident and recovery rows 10, 13, 14, 15 and 20 follow REC-E1–E5 and GOV-M10, where an unconfirmable M-control is the incident trigger (ADV-E-001).
17. **Q-10.** Confirm DEV-D4 closed (RCA#828: "Close D4 upon explicit verification of both empty bypass lists"; owner API 08:03Z = 01:03 PT, owner UI 09:16Z = 02:16 PT, both EMPTY). _Blocks:_ WP-S1-1 gate #3.
18. **Q-12.** Supply the Android coordinator ruling original, or confirm the condensed file.

## E. Containment, risk and scope

19. **Q-6.** Authoritative containment list (CC-A1–A4, CC-PIN, PMC-A1/A2, PREVIEW, ADR-015) and each lift condition. Is owner authorization alone enough to move the CC-PIN alias outside an emergency? _Interim:_ no; stop and escalate.
20. **Q-7, Q-17, Q-27.** Residual-risk series; the end of "current development stage"; RISK2-R7 beyond the Phase 0G merge (_blocks_ S1G7).
21. **Q-14.** WP-S1-0 option A, B or C (`WP-S1-0_RECONCILIATION.md`; B recommended under t3u); OPEN-DECISIONS.md; deliverable 21.
22. **Q-30.** Consequential external actions in the four categories, the RCA#813 §6 Documents definition, whether the browser track is inside Stage 1 (PSS-10), and which slice first proves consequential-action approval (none planned). Includes OTD-16, OTD-17 and OTD-18.
23. **Q-31.** Browser revocation runbook and kill-switch levels, before any live pilot.

## F. Operating model

24. **Q-41 (owner).** May the read-only P0 items (OTD-09 terms review, D-D drafting) start before acceptance under t1u §12? _Interim:_ wait. **Q-25** PROJECT_STATE update loop (a, b or c). **Q-26 and Q-20** ownership and location of the masters. **Q-8** ID qualifiers.

## G. Strategy decisions (one-line options and recommendations: `OPEN_QUESTIONS.md` OTD table)

25. **OTD-06 (director). First workflow.** Research comps evidence is **executor fetch only; browser path UNVERIFIED**. Fallback (Dropbox Sign status) is not demonstrated, has an API and reads personal records (row 1b). Slice 2 is not adopted (PSS-15).
26. **OTD-01, OTD-02.** Rocket-owned engine proposed because Grok Bot's browser is not shown to be callable. Shortlist only.
27. **OTD-09.** Permitted sources; Kijiji, rentals.ca and rew.ca unchecked. Blocker 4.
28. **OTD-04 (owner).** What Touchbase covers. Blocker 3.
29. **OTD-10 to OTD-15, OTD-19.** Retention, telemetry, screenshots, loop caps (relaxation), APK channel.

**Estimates:** ACTIVE_DEVELOPMENT_PLAN §5 (single source; t0 and conditions stated there).

**Answer later, safe defaults apply:** Q-0a (record the MASTER delta), Q-11 (note only), Q-13 (statuses unchanged), Q-18 (references only).
