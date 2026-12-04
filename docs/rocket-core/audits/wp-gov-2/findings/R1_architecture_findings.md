# WP-GOV-2 Phase C, round 1: Architecture and Technical Correctness audit (role 1 of 4)

Auditor: independent architecture reviewer (executor subagent). Date: 2026-12-04 (America/Vancouver).
Mode: read-only. The clone `/workspace/wp-gov-2-audit/rocket-communicator` was verified clean (`git status --porcelain` empty) at HEAD `a499b13`, both before and after the review.

## Inputs actually examined

- Director: `director/t1u_director_acceptance_verbatim.md`
- Proposed masters: `phase-b/ARCHITECTURE_GUIDE.md` (all 59 lines), `phase-b/PRODUCT_ROADMAP.md`, and `phase-b/DECISION_REGISTER.md` §1, §4 and §5. §3 and §6–§7 were seen incidentally in the same file read, and only §6 and §7 are cited, where they touch architecture records.
- Repo at a499b13: `docs/rocket-core/MASTER_ARCHITECTURE.md`; `decisions/ADR-001…021` and `decisions/README.md`; `adr/ADR-DECISION-MATRIX.md`; `deliverables/01–22` (headers plus targeted reads of 05, 06 and 08); `STAGE1_ANDROID_COORDINATOR_SCOPE.md`; `rulings/PHASE_ANDROID_COORDINATOR_RULING.md`; `rulings/PHASE0G_PROPOSAL_RULING_VERBATIM.md`; `packages/rocket-core/**`; `packages/contracts/openapi/**` (path list); `.github/workflows/ci.yml`; `docs/ARCHITECTURE.md` (ownership map); `docs/API_CONTRACT.md` (grep only).
- Transcript extracts: RCA#18, 127, 782, 793, 797, 813, 820 and 905, plus Deliverable B (RCA#792 assistant).
- Context only: `phase-a/open_questions.md` was **not relied on**. No other auditor's work and no `phase-c/` content outside this folder was read.

Not examined in depth: `STAGE1_APPROVAL_ENDPOINT_COMPATIBILITY_ASSESSMENT.md` (pointer check only), `docs/API_CONTRACT.md` body, and the two scope-ruling files beyond their citation in other sources. `docs/DECISIONS.md` is not in my permitted set, so the communicator-law conflict in ARCH-R1-004 is evidenced through `docs/ARCHITECTURE.md`.

## Positive confirmations (no finding)

- ARCHITECTURE_GUIDE names `docs/rocket-core/MASTER_ARCHITECTURE.md` as authoritative, says it is preserved unchanged, and says source controls on conflict. It does not overwrite the master (t1u §2 satisfied at the level of intent; see ARCH-R1-003 for the gap).
- K2, K4 and K5 (RCA#820 §2) are stated accurately. "Stage 1 architectural planning is CLOSED" matches RCA#820 §1.
- WP-GEN-1 pin facts (7.14.0, CLI 2.18.4, committed SHA-256, no retry loop, check names unchanged) match RCA#782 §3 and RCA#793 §2 and §4.
- The shipped Core function names in the guide §4 exist in `packages/rocket-core/src/index.ts`. The boundary policy has an empty internal package allowlist, which matches "no runtime package imports".
- The four coordinator routes (U-1) match Deliverable B §WP-S1-1. No coordinator path exists yet in `packages/contracts/openapi/paths/`, which is consistent with "not implemented".
- PRODUCT_ROADMAP priority order matches t1u §10 and RCA#813 §3 and §6. WP-CU is correctly "not authorized" (RCA#813 §4).

---

## Findings

### ARCH-R1-001 — HIGH — Stage-1/MVP restrictions recast as permanent class-A architectural constraints (silent supersession of MASTER and ADRs)

- **Affected:** ARCHITECTURE_GUIDE §2 ("Permanent constraints (class A)"), rows AI usage, Entity resolution, Follow-ups and Extensibility. DECISION_REGISTER §5 gives D-A, D-B, D-C and R-D class A, and §4 gives ADR-006 "U-5 and K5" as a later modification.
- **Evidence:**
  - The guide's class-A table states "No AI for property selection … No context-assisted second call" (AI usage), "Even one candidate needs confirmation. No property cache" (Entity resolution), "Record only, no delivery" (Follow-ups), and "**No** generic agent framework, plugin infrastructure or extra services" (Extensibility).
  - ADR-006 header: "Approved as an MVP processing strategy, not a permanent restriction." Its ruling text: "It is an MVP strategy. It is not a permanent ban on contextual reasoning … A later, bounded contextual pass is part of the architecture."
  - ADR-014 header: "Approved as software verification, not as permanent manual confirmation." Its ruling text: "Explicit user confirmation of the property is not a permanent separate step before every write. In Stages 1 and 3 it is an initial safety measure."
  - ADR-DECISION-MATRIX: ADR-009 is "D8 reduction of MVP scope … Stage 1 recording only", and ADR-008 "Does not permanently forbid later autonomy". ADR-009 itself: "Delivery is revisited after D5 timezone verification and the notification reliability review."
  - MASTER §9: "Rocket Core may retain identifiers, references, necessary snapshots, derived context and temporary caches where justified." MASTER §10 step 7: "AI-assisted resolution when necessary." MASTER §5 allows separating services "when justified by" security, scaling and similar needs. MASTER §20–§21 give Core ownership of Core-managed reminders.
  - RCA#797 D-A scopes its rule to the Communicator: "Do not introduce a **Communicator** property cache". U-5 and K5 sit inside the Stage 1 plan ruling. RCA#813 R-D is limited to "as part of this amendment".
  - RCA#144 §2 (PHASE0G_PROPOSAL_RULING_VERBATIM): "The working scope defines current stage requirements. ADRs and the master architecture govern system-wide requirements." Android ruling §11: "Future consideration via separately approved scopes is not prohibited." STAGE1 scope l.405 lists exclusions that "are deferred, not rejected".
- **Operational consequence:**
  - A Tier-5 guide would quietly turn stage-scoped limits into permanent law, contradicting MASTER §9, §10, §20 and ADR-006/014. That is the silent supersession t1u §4 forbids.
  - Future stages (Stage 2/3, Core reminders, contextual pass, separately justified services) would look like violations needing "supersession" approvals that were never necessary.
  - The t1u §5 classification would be wrong for these items: they are C/D (stage-scoped) with closure conditions, not A.
- **Recommended correction:**
  - Split each row into a permanent principle (class A, from MASTER or ADR) and a Stage 1 restriction (class D, from RCA#797, 813 or 820, with the closure condition "until a later stage ruling").
  - Examples:
    - AI: permanent = MASTER §6–§7 and "AI never sole enforcement". Stage 1 = U-5/K5 single context-free call, no AI property selection.
    - Entity: permanent = ADR-014 software verification (see 002). Stage 1 = D-A confirm-even-one, no Communicator property cache. K3 snapshot allowed.
    - Follow-ups: permanent = schedule ≠ delivery, no second communicator reminder engine. Stage 1 = record only.
    - Extensibility: R-D as a Stage 1 build restriction. MASTER §5 still governs service separation.
  - Re-class D-A, D-B and R-D in DECISION_REGISTER §5 accordingly. No ruling is needed for this because it is a correction to the guide, not a change of law.

### ARCH-R1-002 — HIGH — ADR-014's permanent software-verification constraint is omitted

- **Affected:** ARCHITECTURE_GUIDE §2, Entity resolution and Autonomy rows.
- **Evidence:** ADR-014 ruling: "Every property-related write requires a resolved authoritative property id, verified user access, verified organization scope, action permission, and a validated relationship between the action and the property. **That software check is permanent.**" The guide's Entity resolution row cites ADR-014 but states only the temporary confirmation rule. The permanent five-part check appears nowhere in the guide.
- **Operational consequence:** The one entity-write control that ADR-014 makes permanent is missing from the master a fresh coordinator will read first. If a later stage legitimately relaxes manual confirmation (ADR-014 allows this under policy), nothing in the active docs preserves the mandatory software check.
- **Recommended correction:** Add the five-part permanent software check as a class-A row sourced to ADR-014. Keep "confirm even one candidate" as the Stage 1 (D-A) restriction.

### ARCH-R1-003 — HIGH — No map of which MASTER sections later binding decisions narrow or modify, and no precedence rule between MASTER and later rulings

- **Affected:** ARCHITECTURE_GUIDE header and §3. DECISION_REGISTER §3 lists MASTER as "Governing" with no supersession column.
- **Evidence:**
  - MASTER is preserved word-for-word (ARCH-R1-018) and still says "Governing document".
  - MASTER §26 (Stage 1) requires "Accept supported shared text or captured content", "Identify the relevant owner relationship if needed" and "8. Schedule the reminder if authorized and supported". Later rulings narrow each of these: ADR-009/D-B for record-only follow-ups, Android ruling §11 excluding share-sheet and screen capture, and STAGE1 scope §5.2 deferring owner-person resolution.
  - MASTER §10 step 7 ("AI-assisted resolution") is narrowed by U-5. MASTER §20 (Core owns scheduling) is narrowed by ADR-009.
  - Deliverable B already recorded one of these as conflict C4: "Master §26 lists shared text, owner relationship and 'schedule the reminder if authorized'. Later rulings exclude share-sheet…".
  - The guide §3 lists seven decision groups chronologically but never names a MASTER section they affect. The header says only that "the source controls", which does not settle MASTER-versus-later-ruling conflicts when both are Tier 2.
  - t1u §2: "The consolidated guide must reference the original authoritative architecture document and identify subsequent binding decisions." t1u §4: "A consolidated document must not silently override a binding requirement."
- **Operational consequence:**
  - A coordinator or Cursor agent reading MASTER §26, which the guide tells them is authoritative, will implement reminder scheduling, shared-content intake or AI-assisted property resolution in Stage 1.
  - Equally, a reviewer has no written rule for why RCA#797 beats MASTER §26.
  - This is the main handover risk for the architecture master.
- **Recommended correction:**
  - Add a "MASTER sections affected by later decisions" table with columns MASTER § | later decision | effect (narrows for Stage 1 / modifies / defers) | class. Seed it with at least §5, §9, §10, §20–§21, §24, §26 and §16–§17 (ADR-008).
  - State the precedence rule explicitly: a later, more specific director ruling narrows MASTER for its stated scope, and MASTER governs everywhere else. If the director prefers a different rule, list it as a director question. Do not assume one.

### ARCH-R1-004 — HIGH (pending verification) — Unrecorded conflict between D-C (Core-only proposals) and the communicator's one-shared-proposal-path law

- **Affected:** DECISION_REGISTER §2 ("Rocket Core rulings cite one communicator decision: D168") and §5 D-C. ARCHITECTURE_GUIDE §2 Proposals row.
- **Evidence:**
  - `docs/ARCHITECTURE.md` l.19, the Ownership and reuse map: "There is **one canonical Task domain**, **one shared proposal/candidate path** … (D157) … a parallel Task model, **a second proposal pipeline**, a second interpretation stack, a second reminder engine … each requires its own approved architecture decision."
  - RCA#797 D-C: "Core proposals exist only in the Core schema and never as TaskSuggestion rows." The guide says product law changes "only through `docs/DECISIONS.md` under its own process" (DR §2).
  - Deliverable B C5 records the related ADR-002 tension but not D157. Within my permitted sources I found no communicator decision approving a Core-schema proposal pipeline.
- **Operational consequence:** At WP-S1-2 and WP-S1-3, an implementer following D-C appears to breach D157 as written in ARCHITECTURE.md, and a reviewer applying communicator law would block. Two binding authorities conflict with no escalation recorded. The proposed masters assert the only communicator dependency is D168.
- **Recommended correction:** Do not resolve this in the guide. Either:
  - cite the communicator decision that already authorizes it, if one exists in `docs/DECISIONS.md` (outside my read scope); or
  - list it as a director/owner question: does director ruling D-C constitute the "approved architecture decision" D157 requires, or must a communicator decision be recorded (for example within WP-S1-2) before implementation?

  Correct DR §2's "one communicator decision" statement either way.

### ARCH-R1-005 — MEDIUM — MASTER §9 ownership misstated as "Core owns coordination only"

- **Affected:** ARCHITECTURE_GUIDE §2, Systems of record row.
- **Evidence:** The guide says "Core owns coordination only and never copies rows". MASTER §9: "Rocket Core owns coordination, memory, workflows and orchestration records … may retain identifiers, references, necessary snapshots, derived context and temporary caches where justified. Cached information must include provenance." The §9 table also assigns conversational context, user preferences, approval records, Core-managed reminders and audit records to Core. Deliverable 05 agrees: "§9 allows identifiers, snapshots, and caches with provenance." K3 permits a durable label snapshot.
- **Operational consequence:** This understates Core's ownership of memory, preferences and workflow records, and contradicts the snapshot and cache allowance. Implementers may wrongly reject the K3 snapshot or Core-owned approval and audit tables, or may place them in communicator tables.
- **Recommended correction:** Quote or point to the MASTER §9 sentence. Replace "never copies rows" with "never duplicates complete application databases; snapshots and caches only with provenance, timestamps and invalidation (MASTER §9, ADR-005)".

### ARCH-R1-006 — MEDIUM — Shipped Core type diverges from binding D-B but is presented as a Tier-4 source of truth without caveat

- **Affected:** ARCHITECTURE_GUIDE §4, "Shipped Core API" row.
- **Evidence:** `packages/rocket-core/src/types.ts`: `MaterialPayload { taskDescription; followUpAt: UtcInstant | null }`. RCA#797 D-B: "Use a validated local calendar date, followUpLocalDate, rather than UtcInstant … Explicitly authorize the narrow Core type change within WP-S1-3." Deliverable B E2 records the same, and E2 also notes `resolveProperty` behaviour.
- **Operational consequence:** A WP-S1-1 or WP-S1-2 implementer treating the shipped API as the technical source of truth would build contracts and persistence around `followUpAt: UtcInstant`, contrary to D-B. That would need rework or would conflict with S1-E durability.
- **Recommended correction:** Annotate the row with "Known pending deltas: `followUpAt` → `followUpLocalDate` (D-B, authorized in WP-S1-3)". Also list the full export surface, including the `instant.ts` helpers and the `PolicyConfig` lifecycle fields.

### ARCH-R1-007 — MEDIUM — STAGE1 scope docs are designated Tier-4 "consult directly" while known-stale passages remain on main and WP-S1-0 is held

- **Affected:** ARCHITECTURE_GUIDE §4, "Stage 1 technical scope" row.
- **Evidence:** `STAGE1_ANDROID_COORDINATOR_SCOPE.md` at a499b13 still contains:
  - l.11, 93 and 101: "The final HTTP confirmation path is unresolved". RCA#127 §2 settled this.
  - l.69 and 73: "A later context-assisted model call" and "optional context-assisted reasoning". U-5/K5 superseded these.
  - §5.3 l.169: "Stored reminder record: a schedule row, only if the existing product already supports…". D-B forbids TaskReminderSchedule.
  - §5.1: a single exact or partial match resolves directly (Deliverable B C3), whereas D-A requires confirming even one candidate.
  - l.7 calls the Android ruling "stored byte for byte", against RCA#144 §2: "may remain labelled as lightly condensed. Do not describe it as verbatim."

  WP-S1-0, which reconciles these, is held (RCA#905 §6; t1u §11).

- **Operational consequence:** Under the guide's own hierarchy, a fresh coordinator consulting the Tier-4 scope directly will read superseded requirements, with only a generic "to be reconciled" warning.
- **Recommended correction:** Add a short "known stale passages until WP-S1-0 lands" list (section/line → controlling ruling), or demote these two docs to "historical working scope, superseded where listed" until WP-S1-0 merges.

### ARCH-R1-008 — MEDIUM — ID-collision analysis is incomplete; DECISION_REGISTER §1 asserts that the Stage 1 IDs don't collide

- **Affected:** DECISION_REGISTER §1.
- **Evidence:**
  - Deliverable B (accepted structure, RCA#797) defines its own series: risks **R-1…R-7** (e.g. "R-5. Whether the existing shared approve mechanism passes revised §2"), evidence **E1–E15**, conflicts **C1–C8** and gates **G1–G8**.
  - These clash with RISK2-R5…R8 ("Retain … R5–R8", RCA#797 §8 and RCA#813 §6), REC-E1…E5, P0G-C1…C6 and GEN1-G1…G6. RCA#793 §3 also uses "G1–G6".
  - ADR-007's status "Decision 5" (Phase 0A) sits beside P0-D5 (ADR-018) in DR §4.
  - "D4" in RCA#782, 793 and 813 means the merge deviation, while ADR-014 is "D4 MODIFY". DR handles this as DEV-D4 vs P0-D4, which is good, but the guide's §3 never uses the qualifier when it cites Phase 0 rulings.
- **Operational consequence:** "R5" or "R-5" and "E2" or "C5" are ambiguous in handover. For example, "R-5 unresolved" could be read as a governance residual risk. Architecture evidence citations (E2, C3–C5) used in this audit have no qualified form.
- **Recommended correction:**
  - Add qualifiers DLB-R1…R7, DLB-E1…E15 and DLB-C1…C8.
  - Map Deliverable B G1–G8 to the existing S1G form explicitly.
  - Add P0A-Dec5 for "Decision 5".
  - Remove the claim that Stage 1 IDs "don't collide", or scope it to the director-issued letter series only.

### ARCH-R1-009 — MEDIUM — PRODUCT_ROADMAP Stage 1 exclusion list is incomplete

- **Affected:** PRODUCT_ROADMAP §3, "Stage 1 excludes".
- **Evidence:** The roadmap lists email/SMS, reminder delivery, maintenance execution, autonomous reminders, PM writes, owner/tenant contact and wider release. Android ruling §11 also excludes voice, share-sheet integration, screenshots and screen capture, Android screen awareness, push notifications, commercial PWA, WhatsApp, long-term memory learning, autonomy levels 3–4, general-purpose PM dashboard questions, additional business capabilities, and (STAGE1 scope l.405) a web coordinator. MASTER §26 still lists "shared text or captured content" (see 003).
- **Operational consequence:** The list reads as exhaustive. Combined with MASTER §26, a reader may treat share-sheet or captured-content intake as in Stage 1 scope.
- **Recommended correction:** Point to Android ruling §11 as the controlling exclusion list, or reproduce it in full, and mark it "deferred, not rejected". Separately, the citation "release to anyone other than Clayton (RCA#782 §3…)" is inaccurate: RCA#782 §3 does not say this. The source is Android ruling §1D ("releasing to other users" needs separate authorization).

### ARCH-R1-010 — MEDIUM — Binding Stage 1 and ADR constraints missing from the guide's constraint table

- **Affected:** ARCHITECTURE_GUIDE §2.
- **Evidence:** None of the following appears in the guide:
  - RCA#127 §4.3 raw-input retention: "Do not retain raw input by default beyond its operational need … Do not automatically include raw input in durable audit records … Do not use raw input for long-term learning".
  - RCA#127 §4.4 provisional numeric defaults (24 h idle, 7-day absolute, 24 h proposal validity). The row says only "configurable policy".
  - ADR-020: the schema "is a namespace. It is not a security boundary … Unrestricted cross-schema SQL that bypasses capability contracts is forbidden".
  - ADR-019 conditions: initial scope "task accept only", no Android or browser copy, and "Do not read the communicator database from Core domain code".
  - ADR-001: the first implementation has "no production routes, database migrations, or AI model calls" inside the package.
  - RCA#127 §2.4: "Prefer existing durable identifiers and database constraints … before introducing a separate idempotency infrastructure".
  - Android ruling §1D: "Client-side feature flags are insufficient".
- **Operational consequence:** The guide says it "tells a reader where each constraint lives", but these data-handling, persistence-boundary and credential constraints are invisible in the active master. Implementers of WP-S1-2, S1-3 and S1-6 could miss them without reading the full rulings.
- **Recommended correction:** Add pointer rows only (one line each, with the source citation). Don't restate the full text.

### ARCH-R1-011 — MEDIUM — Deliverables 01–22 (self-labelled "Proposed") elevated to Tier-4 technical source of truth

- **Affected:** ARCHITECTURE_GUIDE §4, "Detailed design" row.
- **Evidence:** Deliverable 01: "Decisions: ADR-001 through ADR-005. All Proposed." Several others mark items "foundational contract only now". These are Phase-0 working documents written by the implementation assistant. RCA#144 §2: "ADRs and the master architecture govern system-wide requirements". Deliverables are not named as authorities.
- **Operational consequence:** Proposal text gains the same tier as executable contracts and boundary code. Where a deliverable is broader or older than a later ruling (for example deliverable 08 "one interpretation per user turn", 12 reminders, 17 phasing), there is no tie-break short of the general hierarchy.
- **Recommended correction:** Class the deliverables as "reference design (non-binding, Tier 5 or historical); ADRs and rulings control". Keep them preserved and indexed.

### ARCH-R1-012 — MEDIUM — A Tier-5 register supersedes repository records and conflicts with approved WP-S1-0 scope

- **Affected:** ARCHITECTURE_GUIDE §4 ("Deliverable 21 is superseded by DECISION_REGISTER §7"). DECISION_REGISTER §6 ("`OPEN-DECISIONS.md` … Proposed: retire it") and the §7 heading ("replaces `OPEN-DECISIONS.md` once accepted").
- **Evidence:** RCA#820 §4 lists `OPEN-DECISIONS.md` as WP-S1-0 permitted file 6 of 7, with per-file restrictions retained. The guide header says: "This guide does not restate or supersede it." t1u §4: "Any proposed substantive supersession requires explicit director acceptance."
- **Operational consequence:** The draft asserts supersession of a record that a director-approved work package is scoped to update. WP-S1-0 reconciliation (t1u §11) would then conflict with WP-GOV-2.
- **Recommended correction:** Rephrase as "proposed: to be retired or redirected subject to director acceptance and WP-S1-0 reconciliation". Add the item to the consolidated director question set. Until then, describe deliverable 21 as historical, not superseded.

### ARCH-R1-013 — LOW — "Twelve" in-principle ADRs is unsupported; ADR-007 status is inconsistent across sources

- **Affected:** ARCHITECTURE_GUIDE §3 item 1 ("Twelve are still 'in principle'"). DECISION_REGISTER §4 asterisks.
- **Evidence:**
  - `decisions/README.md` shows 9 "Approved in principle" rows (002, 003, 004, 005, 008, 010, 011, 013, 016).
  - ADR headers containing "in principle": 10 files.
  - ADR-DECISION-MATRIX: 10 rows "in principle", plus ADR-009 "D8 APPROVE, and batch text verification".
  - ADR-007 is "Decision 5" in its header and in the README, but "Approved in principle — subject to text verification" in the matrix.
  - No source gives twelve.
- **Operational consequence:** The Q-13 question to the director would carry a wrong count. The ADR-007 status disagreement is itself an unflagged source inconsistency.
- **Recommended correction:** List the exact ADR IDs per source and record the ADR-007 discrepancy as part of Q-13. Don't edit the ADRs.

### ARCH-R1-014 — LOW — Citation and paraphrase inaccuracies

- **Affected:** DECISION_REGISTER §5 D-E; DECISION_REGISTER §4 ADR-012 row, plus the guide's Approvals row citing ADR-012; ARCHITECTURE_GUIDE §3 item 7.
- **Evidence:**
  - D-E is described as "WP-S1-0 before WP-GEN-1". RCA#797: "WP-S1-0 **may** proceed before WP-GEN-1 is merged, subject to separate authorization". That is permissive, not an ordering.
  - Legacy-route rejection (RCA#127 §2.3) is recorded as a later modification of ADR-012 (interface architecture). The ADR it actually alters is ADR-002 ("existing approve path remains the writer"; Deliverable B C5). ADR-012 provision 4 ("client profile must not grant privileges") is at most a supporting link.
  - Guide §3 item 7 adds "Merged as `d2c7f6d` (observed 02:08 PT)". No permitted source supports this: RCA#905 authorizes only merge _preparation_, and the clone is a499b13. That makes it a Tier-6 observation inside an architecture master.
- **Operational consequence:** Minor misreadings of history and of the authority basis.
- **Recommended correction:** Quote D-E's wording. Move the legacy-route modification to the ADR-002 row (keeping ADR-012 as related). Move the merge observation to PROJECT_STATE with its evidence source.

### ARCH-R1-015 — LOW — Owner strategic roadmap classed as a class-A architectural constraint

- **Affected:** ARCHITECTURE_GUIDE §2, "Execution hierarchy" row.
- **Evidence:** The source is RCA#813 §3, "Owner-approved strategic roadmap". RCA#820 K8: "Keep the deferred strategic roadmap distinct from the binding Stage 1 functional scope." RCA#820 §1: the roadmap "does not expand the current Stage 1 implementation scope".
- **Operational consequence:** This blurs owner strategy (t1u §4 tier) and architectural constraints, and invites treating WP-CU-era direction as a current design constraint.
- **Recommended correction:** Move the row to PRODUCT_ROADMAP (strategy) and keep a one-line pointer in the guide.

### ARCH-R1-016 — INFORMATIONAL — MASTER_ARCHITECTURE.md vs RCA#18: wording is identical; the delta is fully characterisable

- **Affected:** ARCHITECTURE_GUIDE header and DECISION_REGISTER §6 ("0.995 coverage of RCA#18", Q-0a).
- **Evidence:** A word-token diff of the repo file against `phase-a/raw-text/0a5a0df6-pos-0018.txt` (after removing the transcript tool's continuation marker) shows exactly one substantive difference: the repo adds the line "(Authored by Clayton's architecture director; received 2026-11-28. Governing document.)". The only other difference is that the §9 ownership table was converted to Markdown pipes. Every other word token is identical (6,557 tokens).
- **Operational consequence:** "0.995 coverage" overstates the uncertainty. Q-0a can be put to the director precisely.
- **Recommended correction:** Replace the coverage figure with this exact two-item delta. Keep the master unchanged (t1u §2).

### ARCH-R1-017 — INFORMATIONAL — Required-check names given as shorthand

- **Affected:** ARCHITECTURE_GUIDE §4, CI row "(Contracts, Domain, Web, Android)".
- **Evidence:** The `ci.yml` job names are "Contracts validate, generate, drift", "Domain lint, test, build", "Web format, lint, test, build" and "Android ktlint, unit tests, api-contract, debug build". RCA#782 §3 and RCA#793 §4 require "existing required check names" unchanged.
- **Operational consequence:** The shorthand can't be used to verify a ruleset or a rename.
- **Recommended correction:** Quote the exact job names, or point to the ruleset baseline.

---

## Items recorded, not resolved (for the director package)

1. D-C vs communicator law D157 (ARCH-R1-004).
2. Precedence rule between MASTER and later, more specific Tier-2 rulings (ARCH-R1-003).
3. Retirement of `OPEN-DECISIONS.md` and the status of deliverable 21 vs WP-S1-0 permitted scope (ARCH-R1-012).
4. The exact set of "in principle" ADRs, and ADR-007's status discrepancy (ARCH-R1-013).

No new decisions were invented. No governance control was weakened by these recommendations. Every correction either restores a qualifier from the source or adds a pointer.
