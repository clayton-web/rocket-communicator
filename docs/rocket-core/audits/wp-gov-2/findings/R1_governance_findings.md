# WP-GOV-2 Phase C, Round 1: Governance and Security Audit (Role 2 of 4)

Auditor: independent Governance and Security review context. Date: 2026-12-04 (PT).
Baseline: repo clone `a499b13` (clean; `git status --short` empty before and after this review).

## Independence and inputs

- Conclusions come only from the sources below and t1u. The parent conversation's Phase A/B summaries and proposed findings were treated as untrusted. They were not adopted or used as a checklist. `open_questions.md` was read for context only.
- Not read: `phase-c/` (other auditors), `phase-b/README.md`, other sessions.
- Read:
  - t1u verbatim (`director/t1u_director_acceptance_verbatim.md`).
  - The drafts `phase-b/GOVERNANCE_AND_SECURITY.md` (GAS), `ACTIVE_DEVELOPMENT_PLAN.md` (ADP), `PROJECT_STATE.md` (PS) and `WP-S1-0_RECONCILIATION.md` (REC).
  - Transcript extracts RCA#162, 169, 247, 277, 296, 309, 517, 637, 643, 659, 663, 670, 707, 737, 759, 782, 793, 797, 813, 820, 828, 848, 865 and 905.
  - From the repo: ADR-015, ADR-019, PHASE0C (grep), ENGINEERING_WORKFLOW, REVIEW_CHECKLIST and SECURITY_AND_PRIVACY (relevant sections), and the containment verbatim ruling files (located; content matches RCA#162/169 by size).
  - The leak, conflict and C/D rows of `traceability_matrix.csv`.
- "RCA#n" = message position n in the Rocket Core Architecture transcript (`phase-a/raw-text/0a5a0df6-pos-0n.txt`).

## Overall assessment

- **What the drafts do well:**
  - The proposed supersessions PS-1 to PS-5 are clearly labelled as proposals. The GAS header and §5 say that "Current" governs until both director acceptance and owner approval are given.
  - I found no case where the PS section silently applies a relaxation.
  - Containment, GOV-M8–M11, GOV-A1–A3, GOV-A5, SECRETS and DATA-ISO are kept.
- **What falls short:** the authorization matrix (GAS §5) and the environment model behind it have gaps. In four places they are looser than the binding sources, and nothing labels those places as proposals. These four are the High findings 001–004.
- **Counts:** 0 critical, 4 high, 9 medium, 5 low, 3 informational.

---

## Findings

### GOV-R1-001 — HIGH — Read-only inspection is treated as free in every environment, including live data and production systems

- **Affected:** GAS §5 matrix row 1 ("Read-only inspection, never reading secrets | all | Task brief | None | Free"). It also conflicts with row 11 ("Live business data … Owner per operation").
- **Evidence:**
  - RCA#169 §2: "Reading ENABLE_REMINDER_DELIVERY and BRIEFING_AUTOMATION_ENABLED is acceptable following Clayton's authorization."
  - RCA#247 §3: the read-only aggregate DB query is "Approved in principle, subject to Clayton's explicit execution authorization… Return counts only."
  - RCA#277 §2: "repeat Q1 and Q5, subject to Clayton's execution authorization." The same message ends: "No production changes, database queries… are authorized by this prompt alone."
  - RCA#296 §3: "Do not query the production database solely to investigate this theoretical possibility." §6: "No production database query is required."
  - RCA#517 §5: "Use read-only aggregate evidence. Do not retrieve personal records… Clayton retains execution authorization authority for the observation."
  - RCA#828 §3, on read-only UI inspection by the Mac agent: "Do not click Save changes… Do not submit settings forms, even when no fields have been changed… If inspection requires a mutation or permission prompt, stop and report." Also: "A new ruleset version, even if the resulting configuration appears identical, must be escalated."
  - RCA#162 §1 allows read-only inspection only "within existing authorized access".
- **Operational consequence:** Using only the masters, a fresh coordinator or agent would conclude that a task brief alone authorizes:
  - read-only queries against the production database or live business data;
  - reading environment flags;
  - opening settings UIs where a stray submit can create a new ruleset version.

  Owner-per-operation authorization and the counts-only, no-personal-records privacy limits would be silently dropped. This weakens a binding requirement, and nothing labels it a proposal.

- **Recommended correction:** Split row 1 into two rows.
  - **1a:** read-only inspection of repository content, CI logs, public endpoints and documentation, within existing authorized access. This stays free.
  - **1b:** read-only access to any production database, live business data, environment flags or settings UI. This needs:
    - owner authorization per operation;
    - aggregate or counts-only output with no personal records or secret values;
    - no form submission, even with no changes, and stop at any mutation or permission prompt (RCA#828 §3);
    - escalation of any new ruleset version.

  Add an RCA#828 READ-ONLY-UI control to GAS §3.

### GOV-R1-002 — HIGH — The PM repository is classified as a shared, non-production environment, although PM merges go live

- **Affected:** GAS §5, environment legend: "**SH** shared or non-production hosted (Preview, test projects, test DB, PM repo)". Also ADP §4 WP-PM-1 ("a merge may go live") and the absence of any PM release-policy prerequisite in GAS §3 and §4.
- **Evidence:**
  - RCA#296 §1 (VERIFIED): "Production and main are aligned… Main is unprotected."
  - RCA#296 §5: "PM main remains unprotected. This is a separate operational risk… before any future PM merge or implementation involving this repository, establish an appropriate repository protection and production release policy. Do not assume that Communicator's branch model or deployment behaviour applies to PM."
  - RCA#797 D-D: "Accept WP-PM-1 as a separately governed PM repository package. Assess its independent production deployment risk before authorization."
  - RCA#309 §1, PMC-A1: verify the workflow state before any PM push, merge or workflow modification.
- **Operational consequence:** Changes to the PM repository would sit under SH-level controls (rows 8 and 12) rather than production controls (rows 7, 9 and 11). PM has no ruleset, no pin and no staged deployment, so a single PM merge is a live production release. The binding prerequisite (a protection and release policy before any PM merge or implementation) appears nowhere in GAS, so a fresh coordinator would not know it applies.
- **Recommended correction:**
  - Reclassify PM `main` merges, PM pushes to `main` and PM Vercel production as **PR**.
  - Add a standing control, PM-REL: no PM merge or implementation until a PM repository protection and release policy is established and accepted (RCA#296 §5), plus the WP-PM-1 production-deployment risk assessment (RCA#797 D-D).
  - Cross-reference PMC-A1 in rows 3, 6 and 7 for the PM repository.

### GOV-R1-003 — HIGH — The merge row omits binding merge preflight conditions and merges "ready" with "merge"

- **Affected:** GAS §5 row 7: "Mark ready or merge to main | … | FRESH-15, GOV-M9 before, GOV-A1 four SUCCESS, GOV-A2 deployment acknowledged | One attempt | …".
- **Evidence:**
  - RCA#905 §4: "Retain separate operation-specific preflights and explicit coordinator GO requirements" for (A) marking ready and (B) merging. RCA#737 §2 and §3 make Operation A and Operation B separate owner authorizations: "Only after Operation A verification succeeds, present a separate complete merge authorization."
  - RCA#737 §4 E and RCA#759 §3 list the merge preflight checks:
    - Production Branch `main`;
    - "Auto-assign Custom Production Domains Disabled";
    - "Ignored Build Step matches the accepted baseline";
    - the pinned deployment exists and is READY;
    - alias `updatedAt` unchanged;
    - WAF v2 with both deny rules;
    - all three probes match;
    - production branch at `c6a5a07`;
    - approved PR description unchanged.
  - RCA#643 A4: "The Ignored Build Step MUST be included in the revised authorization's explicit preflight requirements."
  - RCA#737 §3/§5 and RCA#759 §2/§5 require a normal merge commit only ("No squash or rebase merge") and "Do not delete the source branch."
  - RCA#737 §6 and RCA#759 §6: if post-merge CI or the deployment fails, "report the state and stop. Do not rerun, redeploy or modify configuration."
- **Operational consequence:** Merging into `main` triggers an automatic production-target deployment. Auto-assign Disabled is the control that keeps that deployment from becoming the public alias.
  - Using row 7 alone, a coordinator could merge without checking Auto-assign, Ignored Build Step, the pinned deployment or WAF. That relies on DEPLOY-DISTINCT's generic "reconfirm deployment safeguards", which is not enough.
  - The coordinator could also treat ready and merge as one authorization and one GO, contradicting RCA#905 §4.
- **Recommended correction:**
  - Split row 7 into 7a (mark ready) and 7b (merge). Each gets its own owner authorization, its own fresh preflight and its own GO.
  - List the full merge preflight in GAS, or reference a single named checklist that lists every item above.
  - Add: normal merge commit only, no source-branch deletion, and on post-merge CI or deployment failure "stop and report; no rerun or redeploy".

### GOV-R1-004 — HIGH — Feature-branch pushes create automatic Preview deployments in a shared environment, and PS-1 to PS-4 would multiply them

- **Affected:** GAS §5 environment legend ("**FB** feature branch and draft PR"; Preview is under SH), row 3, and PS-1 to PS-4. Related: GAS §4 PREVIEW.
- **Evidence:**
  - RCA#793 G5: "Explicitly include the expected automatic Vercel Preview deployment associated with the authorized branch and draft PR… Account for automatic CI or preview activity arising from the authorized push and PR creation. Do not assume that one push and PR creation necessarily produce only one automatic event."
  - RCA#247 §7 (GAS PREVIEW): "Record shared credentials, the automation bypass secret and broad GitHub App permissions as deferred remediation risks. Do not claim complete Preview isolation."
  - RCA#737 §2: "If marking ready is expected to trigger automatic CI or preview activity, explicitly disclose that in the owner authorization."
- **Operational consequence:** Row 3 treats a push as an isolated feature-branch action. In fact each push can create a Preview deployment that runs with credentials shared with production.
  - The current column already omits the G5 acknowledgement.
  - PS-1 drops FRESH-15, PS-2/PS-3 allow multiple pushes, and PS-4 drops GO for later pushes. Together they would authorize an unbounded number of shared-credential Preview deployments without a preflight.
  - The proposals are labelled, but their rationale ("nothing shared… is touched", PS-1) is factually wrong while PREVIEW stays open. The director could accept them on a false premise.
- **Recommended correction:**
  - Row 3 (current and proposed): every WP authorization must explicitly include the expected automatic Preview deployments and CI runs (G5).
  - State in PS-1 to PS-4 that Preview is a shared environment while PREVIEW is open. Either limit the relaxations to pushes that do not deploy (for example, an Ignored Build Step baseline), or cap pushes per WP.
  - Correct the PS-1 rationale.

### GOV-R1-005 — MEDIUM — The standing delegation and permission principles of RCA#162/169 are missing

- **Affected:** GAS §3 (SECRETS row only) and the §5 matrix (no row for production credentials or environment variables).
- **Evidence:**
  - RCA#162 (revised authorization model):
    - "3. Permission grants require Clayton's explicit approval and must follow least-privilege principles."
    - "5. Before execution, document the current configuration, intended changes, expected impact and rollback procedure."
    - "6. Following execution, verify…"
    - "7. Record the changes and supporting evidence."
    - "8. Agents must not independently expand their permissions, modify unrelated settings or bypass established authorization gates."
    - "9. Temporary elevated permissions should be revoked when no longer required."
  - RCA#169 §3: "Confirm that the credential handling mechanism is secure and does not expose tokens through chat, logs or repository files. A masked input alone does not establish secure credential storage."
  - RCA#169 §7: the delegation policy "does not supersede: Stop conditions… Separate Communicator and PM containment authorization… Explicit merge authorization… Explicit production deployment authorization."
  - ADP §4 has gate S1G6 (PM credential), but there is no matrix row for it. PHASE0C §2.3: stop on any environment-variable change.
- **Operational consequence:** The masters do not tell an agent that it must never self-expand permissions, that temporary elevation must be revoked, or that a rollback plan must be documented before any production change. A credential, environment-variable or permission change in production has no specific matrix row.
- **Recommended correction:**
  - Add a standing control, DELEGATE (RCA#162 items 1–9 and RCA#169 §3/§7).
  - Add a matrix row: "production credential, secret, environment variable or permission grant". It needs owner authorization per operation (S1G6 where applicable), least privilege, the shortest expiry, revocation afterwards, and a before/after snapshot with a rollback plan.

### GOV-R1-006 — MEDIUM — The independent diff review required for workflow changes is weakened

- **Affected:** GAS §5 row 6, evidence column ("Scope diff review"). PS-3 can also apply here, because it allows corrections inside a declared scope that may include `ci.yml`.
- **Evidence:**
  - RCA#659 §3 (R5): "All future .github/workflows changes require explicit scope authorization and independent diff review before merge."
  - RCA#643 A1: "Preserve required-check integrity in every future workflow modification."
  - RCA#793 §6: "Before pushing, independently review the complete four-file diff against the accepted scope."
- **Operational consequence:** Dropping "independent" lets the author review their own workflow change. Under PS-3, a corrective commit to a declared `ci.yml` could be pushed without a new authorization and without independent review. Workflow integrity is the main mitigation for RISK2-R5.
- **Recommended correction:**
  - Row 6 evidence: "independent diff review before merge (RISK2-R5, RCA#659)".
  - Add to PS-3: corrections that touch `.github/workflows/**` always need a fresh independent diff review, and are excluded from self-authorized correction.

### GOV-R1-007 — MEDIUM — PS-5's rationale overstates what GOV-M9/M10 preserve from GOV-A4

- **Affected:** GAS §5 PS-5 ("Their lasting principle… remains in GOV-M9 and GOV-M10").
- **Evidence:**
  - RCA#643 A4 covers Vercel and Cursor App permissions, Production Branch, Auto-assign, Deploy Hooks, Ignored Build Step, Deployment Checks and the bypass secret: "Any unexpected configuration requires STOP and escalation. Do not modify permissions or settings to resolve a discrepancy. The Ignored Build Step MUST be included…"
  - RCA#663 M9 and M10 cover **rulesets only**.
- **Operational consequence:** If PS-5 were accepted as written, the stop-and-escalate rule for unexpected Vercel settings or App permissions would disappear. An agent could then "fix" an unexpected Auto-assign or Ignored Build Step value.
- **Recommended correction:**
  - Before recording A4 as closed, move its lasting principle into a named standing control, CONFIG-STOP: any unexpected GitHub, Vercel or App configuration means stop and escalate, with no corrective setting change.
  - Move the Ignored Build Step check into the merge preflight (see 003).
  - Correct the PS-5 text.

### GOV-R1-008 — MEDIUM — PS-2 and PS-3 have no limits against binding retry prohibitions or WP-specific limits

- **Affected:** GAS §5 rows 3–5, PS-2 and PS-3. Also ADP §1 WP-S1-0 row and REC.
- **Evidence:**
  - RCA#737 §6 and RCA#759 §6: post-merge `main` CI failure means "no reruns or redeployments are authorized".
  - RCA#517 R5: "Do not… treat successful recovery as a general authorization to disregard future Retry-After responses."
  - RCA#820 §4 (WP-S1-0): "One branch, one commit, one ordinary non-force push, one draft PR."
  - RCA#848 §4: "Do not alter the implementation to artificially achieve" a gate.
  - ENGINEERING_WORKFLOW (Environment Guard): "do not modify application code, tests, package scripts, or CI to compensate for the local environment."
  - The "3 failed correction cycles" and "2 reruns per head" numbers have no source ruling.
- **Operational consequence:**
  - PS-2 row 5 (env "CI") could be read to permit reruns of post-merge `main` CI, or reruns that ignore a Retry-After or 429 response.
  - PS-2/PS-3 could be read as overriding WP-S1-0's ruled 1/1/1/1 limit.
  - Self-authorized corrections could edit tests or gates to pass.
- **Recommended correction:** Add explicit exclusions to PS-2 and PS-3:
  - never post-merge `main` CI;
  - respect Retry-After;
  - never relax limits fixed in a specific WP ruling (RCA#820 §4, RCA#793 G4) unless that ruling is amended;
  - never edit tests, gates or CI to compensate for environment failures;
  - mark the numeric thresholds as coordinator proposals that need director acceptance.

### GOV-R1-009 — MEDIUM — Class D restrictions are not listed with their closure conditions

- **Affected:** GAS §2/§3 and ADP §1/§2. Only GEN1-G4 is treated, inside PS-2.
- **Evidence:**
  - t1u §5 (line 86): "For temporary and work-package-specific restrictions, identify their applicability, expiration or closure conditions."
  - Examples of WP-specific restrictions:
    - RCA#820 §4: WP-S1-0 1/1/1/1, the per-file restrictions, K1 exact-file `.prettierignore` entries, and K8.
    - RCA#793 §4: the WP-GEN-1 four-file scope.
    - RCA#813 §7 / RCA#820: WP-S1-1 has no dependency or lockfile change (K4).
  - The ADP WP-S1-0 row does not state the 1/1/1/1 limit.
  - The C/D rows in the traceability matrix list these items, but the governance masters do not carry them forward.
- **Operational consequence:** Without a D-class list, a coordinator cannot tell which limits bind the next WP and when they end. This invites both leakage (applying GEN1-G4 to everything) and loss (forgetting WP-S1-0's 1/1/1/1).
- **Recommended correction:** Add a compact class D table to GAS or ADP with WP, restriction, source, and closure event. Add the 1/1/1/1 limit to the ADP WP-S1-0 row.

### GOV-R1-010 — MEDIUM — The authority hierarchy makes unconfirmed placements (substantive; escalate, do not resolve)

- **Affected:** GAS §1, Tiers 1, 4 and 5 and Rule 1.
- **Evidence:**
  - Tier 1 places `docs/DECISIONS.md`, PROJECT_CONSTITUTION and AI_CONSTITUTION under "Owner-approved strategic decisions", above binding director rulings (Tier 2). Rule 1 says "A higher tier controls a lower one." `open_questions.md` Q-18 (whether communicator law is in scope) is still open.
  - Tier 5 lists ENGINEERING_WORKFLOW and REVIEW_CHECKLIST as consolidated guidance changed by the WP-GOV-2 maintenance model. Their own headers say they enforce PROJECT_CONSTITUTION/D158 authority: "This checklist enforces higher-authority rules; it does not create product law." This sits awkwardly with GAS Rule 3.
  - Tier 4 says `ci.yml` and `boundary-policy.mjs` are "Changed by: The work package that owns them". This omits RCA#659's explicit scope authorization and independent review.
  - ENGINEERING_WORKFLOW "Out of band" says "Committing and pushing happen only when the user explicitly asks for them in the session". PS-2 to PS-4 do not address this.
- **Operational consequence:**
  - Any coordinator-recorded D-entry could be argued to outrank a binding director ruling.
  - WP-GOV-2 could edit communicator process documents without their own authority chain.
  - Workflow files could be changed on WP ownership alone.

  This is a substantive authority question, and the draft resolves it without labelling it.

- **Recommended correction:**
  - Mark the Tier 1/Tier 4/Tier 5 placements of communicator documents as `[PENDING-DIRECTOR]`, linked to Q-18.
  - State how communicator law (D158 ranks) and Rocket Core director rulings rank against each other. Default to stop-and-escalate on conflict.
  - Amend the Tier 4 "changed by" entry to "the owning WP, under explicit scope authorization; workflow files also need independent review."
  - Escalate in the clarification package.

### GOV-R1-011 — MEDIUM — The Android distribution row omits binding security conditions

- **Affected:** GAS §5 row 12.
- **Evidence:** RCA#797 §5:
  - "Prefer owner-only Google Drive distribution over HTTPS… Use a dedicated test signing key held off-repository, subject to separate authorization. Do not assume USB or ADB access. Do not publish an APK to the public repository."
  - RCA#782 §3 also says not to assume USB or ADB access.
- **Operational consequence:** Using the masters only, the Android test-APK scenario could commit an APK or signing key to the public repository, or create a signing key without separate authorization.
- **Recommended correction:** Add to row 12:
  - no APK or signing key in any repository;
  - the dedicated off-repository test key needs separate authorization;
  - owner-only HTTPS distribution, recording the APK SHA-256 and certificate fingerprint;
  - no USB or ADB assumption.

### GOV-R1-012 — MEDIUM — Row 11 says live data and live writes are not in Stage 1 scope, which is inaccurate

- **Affected:** GAS §5 row 11: "Owner per operation (S1G7); none are in Stage 1 scope".
- **Evidence:**
  - ADP §4 S1G7: "Production migration, activation and live writes", which is a Stage 1 gate.
  - RCA#797 D-A: "Partial-address resolution remains mandatory for final live Stage 1 acceptance". RCA#797 §6: WP-PM-1 (live PM read) is mandatory for final Stage 1 completion.
  - RCA#782 §3 excludes email sending, autonomous reminders and similar capabilities.
- **Operational consequence:** This is contradictory guidance. A coordinator could refuse a legitimately gated live read, or could misjudge which live actions belong to Stage 1 when S1G7 or WP-PM-1 comes up. It undermines the "live business data or external communication" scenario.
- **Recommended correction:** Split row 11:
  - **11a:** live business data reads and writes in Stage 1 (WP-PM-1, S1G7), owner per operation;
  - **11b:** external communication (email, SMS, owner or tenant contact), excluded from Stage 1 and never authorized without a new scope ruling.

### GOV-R1-013 — MEDIUM — The RISK2-R7 scope and its production-activation precondition are missing

- **Affected:** GAS §3 residual risks ("RISK2-R7 … HIGH (RCA#707)"), row 9 and S1G7.
- **Evidence:** RCA#707 §3:
  - "Disposition: CONDITIONALLY ACCEPTED for the Phase 0G merge…"
  - "A future controlled production activation plan must address retention and rollback eligibility."
- **Operational consequence:** The masters do not say that R7 acceptance was scoped to the Phase 0G merge. They also do not say that production activation (S1G7) needs a plan addressing retention and rollback eligibility. A coordinator preparing S1G7 would miss a binding precondition.
- **Recommended correction:** Record the R7 acceptance scope. Add the precondition to S1G7 and row 9: "production activation requires a controlled activation plan addressing deployment retention and rollback eligibility (RCA#707 §3)". Ask the director whether R7 acceptance extends to later merges (it is retained by name in RCA#782, 793, 797 and 820).

### GOV-R1-014 — LOW — Row 9 cites GOV-A3 incorrectly, and ruleset rollback limits are missing

- **Affected:** GAS §5 row 9 ("a ruleset change also needs a director ruling (GOV-A3)").
- **Evidence:**
  - RCA#643 A3 concerns a merge while a ruleset is disabled. It is not about ruleset changes in general.
  - RCA#670 §5: "Rollback is limited to the newly created required-checks-main ruleset… Do not disable a ruleset to permit a merge."
- **Operational consequence:** The citation is wrong (the rule is stricter, not weaker). The prohibition on disabling a ruleset to permit a merge is not stated in the matrix.
- **Recommended correction:** Cite RCA#670 and RCA#643 correctly. Add "never disable a ruleset to permit a merge; rollback only within the approved scope".

### GOV-R1-015 — LOW — Containment table accuracy

- **Affected:** GAS §4.
- **Evidence:**
  - CC-A0 is "Done" (a one-time revocation, RCA#247 §1) but is listed as class C in force.
  - CC-PIN cites RCA#162 and RCA#169. Neither message establishes the alias pin (RCA#162 is the delegation model).
  - PMC-A1 omits RCA#309's scoping: "superseded for this interim containment gate only", meaning the original `disabled_manually` target of RCA#296 is relaxed only for the interim gate.
- **Operational consequence:** This muddles lift and closure analysis (Q-6). A permanent PM control might be judged met by `disabled_inactivity`.
- **Recommended correction:** Mark CC-A0 as E (completed). Correct the CC-PIN sources. Add the interim-only scope and the RCA#296 permanent target to PMC-A1.

### GOV-R1-016 — LOW — The standing evidence-classification discipline is incomplete

- **Affected:** PS labels (V/R/U) and GAS §3.
- **Evidence:** RCA#247 §10, RCA#277 §4, RCA#637 §4 and RCA#670 §6 require: "Distinguish VERIFIED, REPORTED, INFERRED and UNVERIFIED".
- **Operational consequence:** Inferred facts will be labelled R or U, so the distinction the director required is lost.
- **Recommended correction:** Add INFERRED to the PROJECT_STATE labels. List the four-way classification as a standing evidence control in GAS §3.

### GOV-R1-017 — LOW — GOV-M11 is classed F (deferred) although it is a trigger-gated obligation

- **Affected:** GAS §3 GOV-M11.
- **Evidence:**
  - RCA#663 M11: review "before commercial deployment or expansion of developer access".
  - RCA#659: "Review least-privilege options before commercial deployment or expansion of developer access."
- **Operational consequence:** An F label can be read as "not active", and the trigger could be missed when developer access expands, for example when new agents or apps are added.
- **Recommended correction:** Class B with a trigger condition. Name the triggers, including adding any new GitHub or Vercel integration or collaborator, as gates in rows 8 and 9.

### GOV-R1-018 — LOW — ADR-015 and ADR-019 security conditions are not referenced

- **Affected:** GAS §3 SECRETS / DEPLOY-DISTINCT.
- **Evidence:**
  - ADR-015 D9: "Administrative bypass must be restricted and documented". Its consequences section: "Agents still may not deploy."
  - ADR-019 conditions: "Server-side storage only. No browser or Android copy. Explicit organization binding… Rotation, revocation, and a lifecycle… Audit of use… fails closed."
- **Operational consequence:** Stage 1 credential work (WP-S1-2 U-3, S1G6) could go ahead without the matrix pointing to the ADR-019 credential conditions. These may be in ARCHITECTURE_GUIDE, which was outside this audit's read scope.
- **Recommended correction:** Reference ADR-015 and ADR-019 from SECRETS, or from the new credential row (see 005).

### GOV-R1-019 — INFORMATIONAL — Baseline drift and post-merge evidence

- **Affected:** PS "Repository", ADP §1/§2.
- **Evidence:** PS records PR #8 merged as `d2c7f6d` (V) and marks rulesets after the merge as GOV-M9 "U". RCA#663 M9 requires a read-confirm after every authorized merge. RCA#905 §5 sets out the post-merge acceptance requirements.
- **Operational consequence:** None for WP-GOV-2, which correctly leaves this to WP-GEN-1. The acceptance package must be re-pinned under t1u §11.
- **Recommended correction:** None now. Re-pin to the verified main and attach WP-GEN-1 closure evidence when it is available.

### GOV-R1-020 — INFORMATIONAL — Labelling of the proposed supersessions is adequate

- **Affected:** GAS §5 PS-1 to PS-5, and the GAS and REC headers.
- **Evidence:**
  - "Proposed applies only if the PS-n is accepted by the director **and** approved by the owner. Until then, 'Current' governs."
  - REC: "It changes nothing in RCA#820 §4 until it is approved."
  - GAS line 139: no proposal relaxes rows 7–14, etc.
- **Operational consequence:** This meets t1u §4/§12, subject to findings 004, 007 and 008, which concern the content of the proposals, not their labelling.
- **Recommended correction:** None. Note that removing OPEN-DECISIONS.md from WP-S1-0 (REC Option A) shrinks a director-ruled scope. That also needs explicit director acceptance and owner authorization, as REC already states.

### GOV-R1-021 — INFORMATIONAL — BASE, NO-AUTO, GO and FRESH-15 are provisionally classed B

- **Affected:** GAS §3.
- **Evidence:**
  - BASE comes from RCA#813 R-A, which concerns parallel WP-GEN-1/WP-S1-0 coordination.
  - NO-AUTO comes from RCA#820 §6.
  - FRESH-15 originated in RCA#637 ("For future recovery authorizations") and was then retained generally in RCA#643, 663, 670, 707, 737, 759, 782, 793, 797 and 820.
- **Operational consequence:** Keeping them in force pending a ruling is conservative and correct. It does not weaken anything.
- **Recommended correction:** Keep them, pending Q-1, Q-2 and Q-4. The director should rule on class and closure.

---

## Unresolved substantive governance conflicts recorded (not resolved by this audit)

1. Communicator law versus director rulings in the hierarchy (010).
2. Whether FRESH-15, GO, NO-AUTO and the attempt limits are class B or class D (021; PS-1 to PS-4).
3. Whether R7 acceptance extends beyond the Phase 0G merge (013).
4. Whether the PS-5 closure of A4 is acceptable without a replacement CONFIG-STOP control (007).
5. The PM release policy prerequisite before WP-PM-1 (002). This is binding already, so it is a missing item, not a conflict.

## Blockers

None for continuing the audit program. The four High findings must be corrected before acceptance (t1u §7).
