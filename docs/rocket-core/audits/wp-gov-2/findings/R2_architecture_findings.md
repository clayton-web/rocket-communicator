# WP-GOV-2 Phase C, audit round 2: Architecture and Technical Correctness (role 1 of 4)

- Auditor context: independent; conclusions formed only from the permitted inputs (t1u, t3u, phase-d masters listed in the brief, the six strategy annexes, the read-only repo clone, transcript extracts RCA#18/127/782/793/797/813/820/905).
- Repo clone: working tree at `a499b13`, unmodified (`git status` clean). The `d2c7f6d` commit object is present; `git diff a499b13 d2c7f6d` over docs/packages/.github touches only `ci.yml` and three contracts generator files, and the four required CI job names are identical at both commits. Findings citing repo files therefore hold at `d2c7f6d`.
- Read-scope disclosure: two single-line grep hits were returned from files outside the permitted list (`phase-d/GOVERNANCE_AND_SECURITY.md` tier-table header lines, `phase-d/strategy/TASK_HISTORY_TELEMETRY_REPORTING.md` line 113). No finding relies on them. `docs/DECISIONS.md` (D157 text) was not read because it is outside the permitted list; D157 wording is taken as quoted in the package and is unverified by this auditor.
- Nothing here resolves a substantive conflict or creates a decision. "Recommended correction" means a drafting correction or an item to escalate.

Severity counts: critical 0 · high 8 · medium 10 · low 6 · informational 4 (total 28).

---

## ARCH-R2-001 — HIGH — MASTER §27–§29 stage sequence silently superseded

- **Affected:** ARCHITECTURE_GUIDE §3 (MASTER sections narrowed); CLARIFICATION_REQUEST Q-24 (affected-sections list); ACTIVE_DEVELOPMENT_PLAN §6 / STAGE1_RECONCILIATION §2 (PSS list); FIRST_MILESTONE §1 (slice 2).
- **Requirement:** MASTER §27 Stage 2 (read-only business intelligence from PM records), §28 Stage 3 ("The initial write operation will be maintenance request creation"), §29 ("After successful completion of the initial three stages, evaluate expansion…": email integration, document retrieval and generation, real-estate sales workflows). t3u §14: "Do not silently supersede unrelated architectural decisions"; t1u §4: a consolidated document must not silently override a binding requirement.
- **Evidence:** Guide §3 lists only "§26 Stage 1 as the first milestone → PSS-7". Q-24 lists §5, §9, §10, §16–§17, §20–§21, §24, §26. No PSS, OTD or Q addresses §27, §28 or §29. FIRST_MILESTONE §1 proposes slice 2 "Documents, prepare and send for e-signature" as the first consequential action, which replaces MASTER §28's designated first write (maintenance request creation) and pulls §29 post-MVP items ahead of Stages 2–3.
- **Consequence:** Director accepting PSS-1–14 would not knowingly supersede the MASTER three-stage MVP order or its first-write designation. Stage-scoped ADR horizons ("stages 1–3" in ADR-002, ADR-004, ADR-013; "through Stage 3" in ADR-008) lose a defined meaning once work proceeds outside the stage sequence.
- **Correction:** Add §27, §28, §29 rows to Guide §3 and to Q-24; add an explicit PSS entry (e.g., PSS-15) for the MASTER stage order and the §28 first-write designation; ask the director how the stage-scoped ADR horizons apply to browser workflows. Do not resolve in drafting.

## ARCH-R2-002 — HIGH — K2 "No fifth coordinator route" silently superseded

- **Affected:** STAGE1_RECONCILIATION §1 (WP-S1-1 row: "plus a stop route"); ACTIVE_DEVELOPMENT_PLAN §4 (same); FIRST_MILESTONE §3 P1 ("turn, read-state, approve/reject, stop, report"); MVA §1 ("new: core turn, read-state, approve/reject, stop").
- **Requirement:** RCA#820 §2 K2: "Use the additive optional coordinatorContext field on the existing task-detail contract. No fifth coordinator route." U-1 (RCA#797 §4) accepts four versioned routes.
- **Evidence:** The proposals add a stop route and a report route (six routes). K2 is not in the PSS list, the Guide's class D table, or any Q/OTD.
- **Consequence:** A director-ruled interface limit would be overridden by a "scope adjustment" label rather than an explicit supersession.
- **Correction:** Add K2 (and U-1 route count) to the PSS list with the proposed route set, or redesign stop/report to fit within the four routes; record as pending director.

## ARCH-R2-003 — HIGH — Core "Task" table contradicts ADR-002/ADR-020 and the MVA's own claim

- **Affected:** STAGE1_RECONCILIATION §1 (WP-S1-2: "Request, Task, Execution, Approval and UsageRecord tables"); ACTIVE_DEVELOPMENT_PLAN §4 (same); FIRST_MILESTONE §3 P2 (adds PricingBasis); MVA §1 ("Task store … Core execution records otherwise") and §5 ("This is not a second task table").
- **Requirement:** ADR-002 rejects alternative 1 ("Core creates a second task table") and says Core "does not become the task database in the first three stages". ADR-020: "Schema meaning and allowed tables: Rocket Core architecture, recorded here before any migration"; its listed tables are conversation, entity reference, workflow, approval, capability execution, audit, memory.
- **Evidence:** Package-level text proposes a Core table literally named Task, while the MVA asserts there is no second task table. Request, Task, UsageRecord and PricingBasis are not in ADR-020's list; no ADR-020 amendment is proposed (PSS-14 covers ADR-002 only).
- **Consequence:** Internal inconsistency on the most contested ownership boundary (Q-29); a later migration could proceed under "WP-S1-2 scope adjusted" without the ADR-020 record that must precede it.
- **Correction:** Use one consistent term (e.g., Execution/Request records) across annexes and ADP; add an ADR-020 allowed-tables amendment to the PSS list (or under Q-29/OTD-07); keep it pending director.

## ARCH-R2-004 — HIGH — Browser gated steps lack a pre-submit binding check and independent verification

- **Affected:** MVA §4 approval flow steps 5–7 and §3 item 4; BROWSER_EXECUTION_ASSESSMENT §5 item 3 and §2 row 10.
- **Requirement:** MASTER §28: "Bind approval to the proposed action and parameters", "Validate inputs independently of AI output", "Revalidate permissions at execution time", "Confirm creation through the authoritative application". RCA#127 §2.1: reject material overrides; return a verified execution outcome. U-5: no AI for execution verification. t3u §13: a browser agent must not circumvent approval.
- **Evidence:** The token binds `(taskId, stepId, payloadHash, expiry)`, but nothing requires a deterministic read of the live page/form state immediately before the gated click to prove it equals the approved payload; the same untrusted runner (which holds AI-driven page state exposed to injection) runs the success check (MVA step 6). BEA §5 says the gated step is a deterministic click only "where practical", weaker than MVA §3 item 4. `acceptSuppliedExecutionOutcome` (packages/rocket-core/src/approval.ts) only accepts a caller-supplied record; it does not verify.
- **Consequence:** An approved hash can authorize a send whose on-page content (recipient, fields, attachment) was altered by injected content between approval and click; verification by the executing component is not independent.
- **Correction:** Require, per gated step: (a) a deterministic pre-submit read-back of the form/payload compared to the approved snapshot hash, abort on mismatch; (b) the success check performed or re-performed by Core (or via provider API/read-back) rather than trusted from the runner; (c) remove "where practical" or reconcile BEA with MVA. Record as a design requirement for the WP-CU spike and Phase E scenarios.

## ARCH-R2-005 — HIGH — Approval-token mechanism vs "one shared execution mechanism, no new approval engine" is unescalated

- **Affected:** MVA §4 (Core-minted single-use token, `lib/capability` pattern), MVA §6, STAGE1_RECONCILIATION §1 (WP-S1-4: browser gated steps "must use it"), ARCHITECTURE_GUIDE §2 class A "Approvals".
- **Requirement:** RCA#127 §2: "this approval applies to a new HTTP interface, not a new approval engine"; §2.2 the shared mechanism is the task-suggestion approval/persistence path (approveTaskSuggestion / persistApproveTaskSuggestion) and "Do not duplicate approval or business-write logic". D-C: shared mechanism must not be exposed as a bypass route.
- **Evidence:** The shared mechanism ruled in RCA#127 is a task-write path; browser gated steps are not task writes. STAGE1_RECONCILIATION says browser steps must use WP-S1-4, while the MVA introduces a separate token-minting approval path. Neither document records this as a conflict or a question.
- **Consequence:** Either a second approval engine is introduced without a ruling, or the task-write mechanism is stretched to non-task actions without design review; both touch a binding Class A rule.
- **Correction:** Record as an explicit open conflict (new Q or within Q-29/PSS) stating whether browser gated steps generalize the RCA#127 shared mechanism or constitute a separately approved mechanism; make STAGE1_RECONCILIATION and MVA consistent.

## ARCH-R2-006 — HIGH — ADR-014 permanent check: scope for browser-executed property-related writes is undefined, and generalization could drop property binding

- **Affected:** MVA §4 ("Core ↔ PM / property data" row; step 5 "checks ADR-014 when property-linked"), MVA §6 / STAGE1_RECONCILIATION §1 (generalize `MaterialPayload` to a workflow-defined payload hash); ARCHITECTURE_GUIDE §2 Property writes.
- **Requirement:** ADR-014 (D4): "Every property-related write requires a resolved authoritative property id, verified user access, verified organization scope, action permission, and a validated relationship between the action and the property. That software check is permanent." ADR-014 title/problem also covers ambiguous "tenant, or other consequential entity" (MASTER §10).
- **Evidence:** The permanent check is correctly restated in the Guide, MVA and STAGE1_RECONCILIATION §3. But the MVA places it only at the Core↔PM boundary and "when property-linked"; it does not say whether sending a tenancy package for a property (Documents), posting an ad for a property (Ad), or booking a showing (Touchbase) via a browser are "property-related writes". Today `ApprovalPolicyInput` and the proposal carry a mandatory `propertyId` compared at approval (`property-mismatch`); the proposed generalization to an opaque payload hash does not require property/entity ids to remain first-class bound fields. Non-property consequential entities (signers, recipients, tenants) have no stated no-silent-commit rule in browser workflows.
- **Consequence:** The one Class A rule the director singled out could be bypassed by routing property-related external actions through the browser path.
- **Correction:** State that ADR-014 applies to any consequential action whose subject is a property (including external-system writes performed by the browser engine), and that generalized payloads keep resolved entity ids as bound, separately validated fields. If the drafters consider this an interpretation, escalate it rather than decide it.

## ARCH-R2-007 — HIGH — First milestone's environment and production-activation path are unspecified and conflict with S1-F/D-D

- **Affected:** FIRST_MILESTONE §1 (fallback "owner's own Dropbox Sign account"), §4 critical path, §6 owner actions; ACTIVE_DEVELOPMENT_PLAN §5.
- **Requirement:** S1-F: "Synthetic adapters, test credentials and test builds must not access production services." D-D: synthetic test environment, "disabled external side effects", "No production data may be copied into testing." Guide class A Isolation. ADR-001/ADR-015: routes on `main` ship to production; S1G7 (production migration, activation, live writes) plus RISK2-R7 activation plan.
- **Evidence:** Owner actions 6 says authentication is "Test environment only (S1-F)", yet the fallback slice reads the owner's live Dropbox Sign data and the primary slice reads live public websites. The critical path (P0 → S1G1 → A∥B∥D → C → … → F) contains no production-activation gate (S1G7/ADR-015 lift, Q-6) although a "useful" workflow for the owner requires one; MVA puts the routes in `apps/web`, which deploys from `main`.
- **Consequence:** Either the first milestone violates S1-F/D-D in the test environment, or it requires production activation that is neither scheduled nor estimated; the 3–5 week estimate omits that gate.
- **Correction:** State in which environment each milestone step runs; add S1G7/ADR-015 (Q-6) to the critical path and estimates; record the S1-F/D-D tension for live external reads/owner accounts as a director question.

## ARCH-R2-008 — HIGH — PSS-9 labelled "tightened, not relaxed" though it relaxes U-5/K5

- **Affected:** ACTIVE_DEVELOPMENT_PLAN §6 PSS-9; CLARIFICATION_REQUEST §C row 9 ("U-5/K5 (tightened)"); STAGE1_RECONCILIATION S-9.
- **Requirement:** U-5 (RCA#797 §4): "Retain one context-free AI fallback call only… Do not authorize a context-assisted second model call." K5 (RCA#820): "One context-free fallback call only." RCA#127 §4.2: safety limits before any AI pilot.
- **Evidence:** An AI-controlled browser loop is a multi-call chain whose calls receive page context and choose actions — beyond "one context-free fallback call". Adding caps does not make the change a tightening; the cap list is a mitigation of a relaxation.
- **Consequence:** Approvers are told a safety supersession is a tightening; the owner/director may accept it without the scrutiny a relaxation of a binding AI-safety limit warrants (t1u §4, §5).
- **Correction:** Relabel PSS-9 as "relaxation of U-5/K5 with proposed compensating caps", requiring director and owner acceptance; keep caps as conditions.

## ARCH-R2-009 — MEDIUM — Class A ("permanent") table includes stage-scoped and supersession-candidate items

- **Affected:** ARCHITECTURE_GUIDE §2 class A.
- **Requirement:** t1u §5 classification A–F; the brief's check that Stage limits are not treated as permanent (and vice versa).
- **Evidence:** "Systems of record: The communicator Task stays authoritative" — ADR-002 is titled "for stages 1–3" and says "Moving task ownership later is a separate decision". "Registry" — ADR-004 is "for Phase 0 and stages 1–3". "Data handling" cites RCA#127 §4.3, a Stage 1 ruling now under PSS-11. "Telemetry" ADR-021 is under PSS-5. "Interfaces: Commercial PWA deferred" is class F. "Isolation" cites S1-F/D-D (Stage 1 decisions). Only classes A and D appear in the Guide.
- **Consequence:** Stage-horizon decisions are presented as permanent, which can block Q-29/OTD-07 or mislead a fresh coordinator; items marked permanent are simultaneously proposed for supersession.
- **Correction:** Annotate horizon ("through Stage 3") on ADR-002/004 rows; move PWA deferral to F; mark Data handling/Telemetry as "principle permanent; Stage 1 specifics under PSS-11/PSS-5"; cross-reference where B/C/E/F classes live.

## ARCH-R2-010 — MEDIUM — Proposed precedence rule (Q-24) does not cover owner amendments or broadening rulings

- **Affected:** ARCHITECTURE_GUIDE §3 precedence rule; CLARIFICATION_REQUEST Q-24; DECISION_REGISTER §3 (t3u as Tier 1).
- **Requirement:** MASTER §37 (user is final authority), §39 ("master architecture document should evolve through controlled revisions"); t1u §2 (preserve MASTER unchanged), §4 (owner-approved vs director rulings).
- **Evidence:** The rule addresses only "a later, more specific director ruling [that] narrows MASTER". t3u is an owner amendment that resequences/broadens (browser engine, Core task history) rather than narrows. With MASTER frozen (t1u), §39's controlled-revision path is unavailable, and the rule gives no route for MASTER-level change.
- **Consequence:** Under the proposed rule MASTER would still govern over t3u for non-narrowing content, contradicting t3u's Tier 1 listing; the interim "stop and escalate" keeps it safe but leaves the precedence question incomplete.
- **Correction:** Expand Q-24 to ask how owner amendments and broadening rulings rank against MASTER and how MASTER-level changes are recorded given t1u's preservation rule.

## ARCH-R2-011 — MEDIUM — Stage 1 exclusion "additional business capabilities" not covered by PSS-10

- **Affected:** ACTIVE_DEVELOPMENT_PLAN §6 PSS-10; STAGE1_RECONCILIATION S-10; PRODUCT_ROADMAP §4.
- **Requirement:** Android ruling §11 controlling list / STAGE1_ANDROID_COORDINATOR_SCOPE l.405 excludes "general-purpose PM dashboard questions; additional business capabilities", among others.
- **Evidence:** PSS-10 names only "no email or SMS sending, no PM writes" and says "Keep the exclusions for the first slice". A read-only Research comps workflow is itself an additional business capability excluded in Stage 1.
- **Consequence:** PSS-10 as worded is self-contradictory; accepting it would not authorize the proposed first slice. Root cause shared with ARCH-R2-001 (unclear whether browser work is inside Stage 1).
- **Correction:** Enumerate every exclusion item each PSS lifts (at minimum "additional business capabilities") and state whether the browser track is inside or outside Stage 1.

## ARCH-R2-012 — MEDIUM — R-D is mis-anchored as the barrier to a runner host; its positive requirement is omitted

- **Affected:** MVA §1 ("Any of these needs explicit supersession or authorization of R-D"); PSS-6; ARCHITECTURE_GUIDE class D Extensibility.
- **Requirement:** R-D (RCA#813 §2): avoid coupling shared orchestration/approvals/permissions/verification to property-linked capture; preserve reusable mechanisms; "Do not build … additional services as part of this amendment". MASTER §5: services separate only when justified (security, scaling, workload, etc.). RCA#813 §4: no provisioning or provider commitment.
- **Evidence:** R-D's prohibition is scoped to that amendment. The continuing constraints on a runner host are MASTER §5's justification test, ADR-001's conditions, and RCA#813 §4. The Guide restates only R-D's prohibition, not its decoupling requirement, which actually supports the proposed generalization.
- **Consequence:** The director may be asked to supersede the wrong instrument, while the MASTER §5 justification for a separate service goes unargued.
- **Correction:** Re-anchor PSS-6/OTD-02 to MASTER §5 justification (meaningfully different workload, security boundary) plus RCA#813 §4; add R-D's positive requirement to the Guide.

## ARCH-R2-013 — MEDIUM — D-C extended to browser proposals without the Q-22 caveat; Q-22/Q-29 missing from the critical path

- **Affected:** STAGE1_RECONCILIATION §1 (D-C "Reusable rule that applies to browser proposals"); FIRST_MILESTONE §4 critical path and "Genuine blockers".
- **Requirement:** D-C (RCA#797) is a legacy-bypass-protection rule for task proposals vs TaskSuggestion rows; D157 per package quote; Q-22 interim "both stand; stop on conflict"; Q-29 blocks the new t3u packages.
- **Evidence:** ACTIVE_DEVELOPMENT_PLAN §4 adds "(subject to Q-22)", STAGE1_RECONCILIATION does not. WP-S1-2–4 are reclassified "essential before the first slice" and Q-22 blocks them, yet the critical path and blocker list name only P0/OTD items, not Q-22 or Q-29.
- **Consequence:** Extension of a director ruling beyond its text (contrary to the interim precedence rule) and an understated critical path.
- **Correction:** Add the Q-22 caveat to STAGE1_RECONCILIATION; mark the extension to browser proposals as a proposal; list Q-22 and Q-29 on the critical path and blocker list.

## ARCH-R2-014 — MEDIUM — Runner option (c) has no defined execution driver

- **Affected:** MVA §1 option (c); OTD-02; BEA §2 row 9.
- **Requirement:** MASTER §20 centralized scheduling; S1-D lifecycle; Android has no push (D017) and polls.
- **Evidence:** Option (c) drives the provider session "step by step from Core" with each step a short request, but does not say what invokes each step. If Android read-state polling advances execution, the client becomes the scheduler and execution stalls when the phone is idle; a cron/queue would be the "additional service" option (c) was meant to avoid.
- **Consequence:** The preferred option may be infeasible or may reintroduce the service it avoids.
- **Correction:** Require the spike to name the step driver and confirm that read-state routes are side-effect-free.

## ARCH-R2-015 — MEDIUM — Owner-Mac exception path conflicts with "never circumvent a block"

- **Affected:** BEA §2 row 5 and §4; OTD-03; ARCHITECTURE_GUIDE §5 conflicts table ("Site blocks are never circumvented").
- **Evidence:** Paragon returns Cloudflare 403 to cloud networks; the owner-Mac route "defeated" that block via a residential IP. OTD-03 recommends a per-site exception for exactly this. BC MLS/Paragon rules are also recorded as barring scraping.
- **Consequence:** The exception path is a block-circumvention mechanism plus a high-privilege trust expansion, contradicting a stated rule.
- **Correction:** Record the contradiction explicitly in OTD-03 for director/owner decision; do not present the Mac route as compatible with the no-circumvention rule.

## ARCH-R2-016 — MEDIUM — Documents scope and execution-method order departures not recorded

- **Affected:** FIRST_MILESTONE §1 (slice 2; fallback); PRODUCT_ROADMAP §3; OTD-16.
- **Requirement:** RCA#813 §6 Rocket Documents: "Document generation, template population, validation, document preparation and export. Prioritize deterministic document software." t3u §5 method order (direct API first).
- **Evidence:** Slice 2 "prepare and send for e-signature" adds an external communication not in the RCA#813 §6 definition. The fallback slice does a Dropbox Sign status check by browser although Dropbox Sign has an API (OTD-16), which would be method 1 and no longer a browser workflow.
- **Consequence:** Scope expansion of a defined category without a PSS entry; fallback may not satisfy t3u §15 "bounded browser workflow" if done by API, or departs from t3u §5 if done by browser.
- **Correction:** Add the Documents scope change to the PSS list (or Q-30); state the fallback's execution method and justification under t3u §5.

## ARCH-R2-017 — MEDIUM — New architectural decisions lack ADR records; ADR-019 identity model not extended to Core→runner/provider

- **Affected:** MVA §1, §4; OPEN_TECHNICAL_DECISIONS; DECISION_REGISTER §4.
- **Requirement:** MASTER §38 (agents must not independently introduce workflow engines, database structures or authentication systems), §39 (decision record fields), §41 (architectural decisions need RCA review and user approval). ADR-019 four identities, scope, rotation, audit.
- **Evidence:** The browser engine, adapter, runner host, Core-schema tables and provider credential are tracked only as OTD rows. ADR-019 is applied to Android/secrets, but no identity/scope/rotation/audit model is stated for Core→runner or the provider API key (only "held as a server secret").
- **Consequence:** Acceptance would rest on non-ADR records for decisions MASTER classifies as architectural.
- **Correction:** Note that each accepted OTD with architectural effect needs an ADR (or ADR amendment) before implementation; add a Core→runner/provider credential row mirroring ADR-019 conditions.

## ARCH-R2-018 — MEDIUM — Audit of browser approvals routed to the communicator `AuditEvent`

- **Affected:** MVA §1 ("AuditEvent pattern"), §6 ("Prisma AuditEvent … Audit of approvals, gated actions and kill-switch events"); STAGE1_RECONCILIATION §1 ("reusable without modification").
- **Requirement:** ADR-020: Core rows (including audit) in the Core schema; "Core domain code does not query communicator tables"; no unrestricted cross-schema SQL. RCA#127 §2.4 shows `AuditEvent` written in the communicator task transaction.
- **Evidence:** The MVA reuses the communicator `AuditEvent` model for Core-owned browser approvals and kill-switch events, not a Core-schema audit table.
- **Consequence:** Blurs schema ownership and the least-privilege DB design (U-3).
- **Correction:** Say "AuditEvent field pattern in a Core-schema audit table" unless a ruling allows writes to the communicator table; flag under U-3/Q-29.

## ARCH-R2-019 — LOW — Task-state vocabularies are not mapped

- **Affected:** MVA §4; BEA §2 rows 11–14; ARCHITECTURE_GUIDE §5.
- **Evidence:** t3u §8's eight states, S1-D "exact" conversation/proposal/execution states, and annex states (`awaiting_owner_auth` as a sub-state of running, `outcome_uncertain`) are not mapped to one another.
- **Correction:** Add a state-mapping table to the MVA or to a WP-S1-2' input.

## ARCH-R2-020 — LOW — PSS-8 omits the binding sources of the Documents-first order

- **Affected:** PSS-8; OTD-06.
- **Evidence:** PSS-8 cites only t1u §10. The order is also stated by RCA#813 §6 (owner-confirmed) and RCA#820 §5 ("Specialized agent priorities remain").
- **Correction:** Cite all three sources in PSS-8/OTD-06.

## ARCH-R2-021 — LOW — Whether t3u §1 supersession takes effect on its own is ambiguous

- **Affected:** PRODUCT_ROADMAP §2 heading ("supersedes the earlier owner sequence") versus the same section ("They stay binding until the director accepts PSS-…").
- **Evidence:** t3u §1 "supersedes previous amendments covering these subjects"; t1u §4 requires director acceptance for substantive supersession; t3u §20 keeps governance binding.
- **Correction:** Use one wording, e.g., "t3u is the current owner strategy; operative sequencing rulings remain binding until PSS acceptance", and list the question for the director. Do not resolve it in drafting.

## ARCH-R2-022 — LOW — STAGE1_RECONCILIATION cites superseded phase-b drafts as sources

- **Evidence:** Header: "Sources: phase-b/ACTIVE_DEVELOPMENT_PLAN.md…; phase-b/ARCHITECTURE_GUIDE.md; phase-b/DECISION_REGISTER.md".
- **Correction:** Re-cite against the phase-d masters or note that the coherence pass re-verified the content.

## ARCH-R2-023 — LOW — Touchbase described as a third-party product; rulings say "internal"

- **Evidence:** RCA#813 §6 and RCA#820 §5: "the internal REALTOR showing scheduling system". WORKFLOW_KNOWLEDGE §2 describes a board-wide third-party product.
- **Correction:** Add the "internal" wording to OTD-04 as part of the question to the owner.

## ARCH-R2-024 — LOW — Phase 0G typing bans "verified" in rocket-core; t3u records a "verified outcome"

- **Evidence:** `packages/rocket-core/src/types.ts` forbids the kinds `execution-succeeded`/`verified-execution` and the fields `success`/`verified`; MVA §6 assigns "outcome acceptance" to rocket-core and plans to generalize its types; t3u §8 records "Verified outcome".
- **Correction:** State that verification stays outside the pure module (as Phase 0G intends) and that generalization must not remove the banned-field typing.

## ARCH-R2-025 — INFORMATIONAL — Proposals are clearly marked as not in force (check passed)

- PSS-1–14 ("none is in force", "binding until accepted"), OTD-01…20 ("Recommendation (non-binding)"), the first-slice choice (`[PENDING-DIRECTOR OTD-06]`), and the provider shortlist ("Spike shortlist, not a selection") are consistently labelled in the ADP, Guide §5, DECISION_REGISTER §3/§6, the annex banners and CLARIFICATION_REQUEST. Exceptions are noted in ARCH-R2-002, -003, -005 and -013, where proposal content is described as "scope adjusted" or "reusable" without a PSS flag.

## ARCH-R2-026 — INFORMATIONAL — ADR-014 permanent check text preserved (check passed, subject to ARCH-R2-006)

- Guide class A, MVA §4, STAGE1_RECONCILIATION §3 and DECISION_REGISTER §4/§5 restate all five ADR-014 elements and the "permanent" qualifier, and they correctly keep explicit confirmation as a Stage 1 measure (D-A, class D).

## ARCH-R2-027 — INFORMATIONAL — D-C vs D157 and t3u vs D157 are escalated, not resolved (check passed)

- Q-22 and Q-29 present the options without picking a winner, and set the interim rule "both stand; stop on conflict". This auditor could not verify D157's wording, because `docs/DECISIONS.md` is outside the permitted reading list.

## ARCH-R2-028 — INFORMATIONAL — Repository facts verified

- `packages/rocket-core` exports `bindApprovalSnapshot`, `proposalDiffersFromSnapshot`, `evaluateApprovalPolicy` and `acceptSuppliedExecutionOutcome`. `MaterialPayload = {taskDescription, followUpAt: UtcInstant|null}`. `packages/ai` has `max_tokens` limits but no usage or token capture. The four CI jobs are unchanged between `a499b13` and `d2c7f6d`. `apps/android` and `apps/web/lib/*` claims were not verified, because they are outside the permitted reading list.
