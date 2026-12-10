# Open Items (Level 2)

> **Level 2.** Replaces the Phase F `OPEN_QUESTIONS.md` (archived). Load to check what is still undecided. When an item is decided, record it in DECISION_REGISTER and delete the row here. Until decided, the existing binding rule applies. Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`).

## 1. Owner decisions (t5u §12; only those that need the owner)

Decided and recorded as owner strategic approval, not operational authorization (DECISION_REGISTER §2b): OD-1, OD-5′ (P-1), OD-10, OD-11, OD-12.

| OD          | Decision                                                                                                                                                                    | Recommendation                                                                                     | Needed before                                                                                   |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 3           | AI provider and model name and the API-key path (t168u limits of 25 steps, US$0.50 per task and US$50 per month were removed by the Dec 10, 2026 OD-3 amendment, DECISION_REGISTER §2c; no other AI spending cap replaces them) | Name them at the WP-AGENT-1 authorization; the owner places the key (row 10)                       | Any live AI-browser execution (row 16). Not WP-RC-A′. The amendment does not authorize a billing change |
| 4           | Telemetry and metadata retention: 13-month metadata with content scrub at 30 days; derived task-description retention; screenshot TTL (proposed at most 7 days, owner-only) | Accept as proposed                                                                                 | Live data (milestone B). Milestone A uses synthetic data under existing DATA_RETENTION defaults |
| 6           | Exact Touchbase workflow scope (OTD-04: the internal REALTOR showing-scheduling system; are its messages external communications?)                                          | A discovery session before design                                                                  | Touchbase category only                                                                         |
| 7           | Paid API subscriptions (Dropbox Sign API, OTD-16; others as they arise)                                                                                                     | Decide per workflow when it is scheduled                                                           | The corresponding workflow                                                                      |
| 8           | Advertising publication boundaries: posting channel under Craigslist terms (OTD-17), image rights (OTD-18)                                                                  | Rocket prepares; the owner publishes; owner or licensed images only                                | Ad Generator publishing                                                                         |
| 9           | Other consequential business permissions: which action classes each category may perform after runtime approval; which workflow proves milestone D                          | Choose one low-risk, reversible action for milestone D                                             | Milestone D                                                                                     |
| D-1         | Vercel plan compliance result for Rocket Core use                                                                                                                           | Per director ruling t183u; request billing authorization only on a compliance or technical trigger | Any hosted test beyond personal or non-commercial use; WP-PILOT-1                               |
| PS-R        | The allowlist of public sites and each source's terms check                                                                                                                 | The Dec 10, 2026 signature records the Q-36 R2 class-level boundary (BROWSER_CONTROLS row 14): unauthenticated, fresh profile, classifier-enforced, stop on block, prohibited destinations denied. Ordinary public-site variations within that verified class need no further authorization | WP-PILOT-1 (row 14)                                                                             |
| CA-0        | The consequential action catalog and Android approval design                                                                                                                | Draft in WP-AGENT-1                                                                                | Any consequential action (row 17)                                                               |
| D-D / ENV-1 | Provisioning scope for the synthetic and owner-only environments (separate, no shared credentials)                                                                          | Draft, then owner approval per operation (rows 7, 10)                                              | Phone demonstration of MS-A; WP-PILOT-1                                                         |

Not owner decisions now: the kill-switch runbook (Q-31) is drafted for owner and director approval before the secure live pilot.

## 2. Formal amendments (t5u §3, §8, §11; minimum set; drafts in the Phase G package `AMENDMENTS.md`)

| AM  | Record amended or added                               | Change in one line                                                                                                                                                                                   | Carried by                                | Before                                 |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| 6   | Communicator decision on D162 + DATA_RETENTION update | Core instructions persist only as derived descriptions; retention per OD-4                                                                                                                           | Milestone B WP                            | Live data                              |
| 7   | ADR-014 clarification                                 | Applies to external property-related actions; property id bound and separately validated in generalized payloads; none required for unrelated workflows                                              | Milestone D WP                            | First property-related external action |
| 11  | Browser execution budgets (U-5/K5 scope note)         | U-5 stays for Stage 1 interpretation; browser budgets per execution plus global limits                                                                                                               | Milestone B WP (or earlier if AI is used) | Live AI-browser execution              |
| 12  | `ROCKET-DEV.md` scope note                            | One read-only `dev.assignment.propose` capability; all other Rocket Dev exclusions stay (EDD-33)                                                                                                     | WP-GOV-2-IMPL                             | WP-CC-1                                |
| 13  | `reference/governance-rules.yaml` status              | Development-governance index (DD-5), distinct from the business-runtime instruction index (CORE_INSTRUCTION_CATALOG). Changes are row 5 class; D165 relabelled manual verification (not CI-enforced) | WP-GOV-2-IMPL                             | WP-CC-1                                |

Register-only records (no amendment): MASTER §26–§29 sequencing superseded within scope (EDD-03, EDD-04; MASTER unchanged); PSS-13 stale-document correction.

## 3. Remaining director items (safe defaults apply; none blocks milestone A)

- **Q-12 (answered for the record).** The missing record is the verbatim original of the 2026-12-01 director ruling "Proposed Android Phone Coordinator Interface" (decisions A–F, §2–§14). The repository holds only `rulings/PHASE_ANDROID_COORDINATOR_RULING.md`, whose header says the lists are transcribed faithfully and the wording is lightly condensed. **It does not block milestone A:** the clauses milestone A relies on (Decision B, Android as the first client; Decision D, separate authorization for build, install, backend and enablement, with backend enforcement; §11 exclusions) are conservative as written, and WP-RC-A lifts no exclusion for live use. It becomes material only if a later slice must lift a §11 exclusion by its exact wording; the director can then restate the lift in that slice's ruling. Label: "condensed; original not available".
- Q-0a (record the MASTER delta), Q-11 (two condensed files labelled verbatim), Q-13 (ADR "in principle" statuses), Q-18 (communicator docs referenced): defaults unchanged.
- Q-25 location of PROJECT_STATE: decided. In-repo, updated by human-accepted ordinary commits (EDD-36; t166u C11).
- Q-30 remainder: whether the browser track sits inside Stage 1. Proposed: outside Stage 1, under its own milestones A–D.
- Q-31 kill-switch levels and revocation runbook: before the secure live pilot.
- BX-15 injection response: proposed; not in force. Applicability to synthetic pages is unresolved. The former synthetic-page injection stop is historical, in Git at `e7496600` (retired ACTIVE_DEVELOPMENT_PLAN §6). Core does not retrieve BX-15.

## 4. Question index (Phase F Q-ids)

Closed by t5u: Q-1–Q-5, Q-21 (EDD-20; matrix effective, director ruling t184u R3) · Q-6 (21) · Q-7, Q-17, Q-27 (24) · Q-8 (28) · Q-9 (22) · Q-10 (23) · Q-14 (26) · Q-20 (28) · Q-22 (07) · Q-23, Q-29, Q-37 (06, with AM-1–AM-6) · Q-24 (04) · Q-28 (25) · Q-32 (13) · Q-33, Q-39 (09) · Q-34 (17) · Q-35 (10) · Q-36 (16) · Q-38 (27) · Q-40 (05). Owner: Q-26 → OD-10, Q-41 → OD-1 (both decided, DECISION_REGISTER §2b). Open, §3: Q-0a, Q-11, Q-12 (answered above), Q-13, Q-18, Q-30 (remainder), Q-31. Q-25 decided (§3).

## 5. Communicator questions moved from docs/OPEN_QUESTIONS.md

This is the open-item home. `docs/OPEN_QUESTIONS.md` points here.

| #   | Question                                                                                            | Blocks  | Notes                                                                |
| --- | --------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------- |
| 1   | Exact primary Android dialer application (device target: Galaxy S24+ per D040)                      | A10–A11 | OEM dialer behaviour varies                                          |
| 3   | Capability-link / production hostname and whether a custom domain is required before private deploy | A15     | A7 uses `NEXT_PUBLIC_APP_URL` (D094). Formerly tracked as #3 and #13 |
| 12  | Tombstone / audit retention after content purge                                                     | A13     |                                                                      |

## 6. Routing that this package cannot edit

- **OD-ROUTE-DECISIONS.** `docs/DECISIONS.md` Notes still says Open → `OPEN_QUESTIONS.md`. This package must not edit that file. `docs/OPEN_QUESTIONS.md` is a pointer to this file. The Notes line stays until an authorized edit of `docs/DECISIONS.md`.
