# WP-GOV-2 Phase C, audit round 2: Governance and Security findings (role 2 of 4)

- **Auditor:** independent Governance and Security reviewer (round 2)
- **Date:** 2026-12-04, about 03:00 PT (UTC-7)
- **Package reviewed:** phase-d revised masters and strategy annexes, pinned to main `d2c7f6d`
- **Independence:** findings come only from the permitted inputs listed below. I did not read round-1 audit outputs, other round-2 outputs, FINDINGS_DISPOSITIONS, the pre-coherence backup, phase-b README, or parent-chat findings. I sent no messages to other agents. No repository, settings, credential, deployment or database action was taken.
- **Inputs read:** director `t1u` and `t3u` verbatim; phase-d GOVERNANCE_AND_SECURITY, ACTIVE_DEVELOPMENT_PLAN, PROJECT_STATE, OPEN_QUESTIONS, CLARIFICATION_REQUEST, WP-S1-0_RECONCILIATION, PRODUCT_ROADMAP; strategy BROWSER_EXECUTION_ASSESSMENT (BEA), TASK_HISTORY_TELEMETRY_REPORTING (THT), MINIMUM_VIABLE_ARCHITECTURE (MVA), OPTIMIZATION_STRATEGY, OPEN_TECHNICAL_DECISIONS (OTD), WORKFLOW_KNOWLEDGE (site-policy content only); transcript extracts RCA#162, 169, 247, 277, 296, 309, 517, 637, 643, 659, 663, 670, 707, 737, 759, 782, 793, 797, 813, 820, 828, 848, 865, 905; repo clone ADR-015, ADR-019, ADR-021, PHASE0C-DEPLOYMENT-CONTAINMENT, SECURITY_AND_PRIVACY, ENGINEERING_WORKFLOW, REVIEW_CHECKLIST, DATA_RETENTION, and the two containment ruling files.
- **Severity scale:** Critical = a control is relaxed now, or something unauthorized becomes executable. High = a fresh coordinator working from the masters would likely breach a binding rule, or a binding owner requirement has no control. Medium = an incomplete, misreferenced or conflicting control that needs correction before acceptance. Low = precision, labelling or traceability.

**Totals:** 0 Critical, 3 High, 12 Medium, 6 Low (21 findings).

Every recommended correction below is either a drafting correction or an item to escalate for a ruling. None of them decides a question that belongs to the director or the owner, and none weakens a control.

---

## GOV-R2-001: Site-policy compliance is not a control, and the annexes present block circumvention as an option

- **Severity:** High
- **Affected:**
  - GOVERNANCE §6: BX-1 to BX-9, and the "Proposed tightening" list, which reads "A site-policy register… Site blocks are never circumvented", marked _not in force_.
  - BEA §1 row 4, §2 rows 5 and 6, §3 (residential proxies, Owner-Mac row), §4 (the Owner-Mac "Bot detection… got through").
  - OTD-03.
  - WORKFLOW_KNOWLEDGE, Research.
- **Requirement:**
  - t3u §5: browser interaction is "subject to service policies and security requirements".
  - t3u §6 requires an assessment of "Website access policies and automation restrictions".
  - RCA#813 §4: WP-CU must address "Third-party platform permissions and automation restrictions".
  - RCA#813 §6 (Touchbase): "subject to authorized access methods and platform restrictions".
- **Evidence:**
  - None of BX-1 to BX-9 requires compliance with site terms. The only site-policy rule is a proposal that is explicitly _not in force_, even though t3u §5 makes compliance an owner-binding condition.
  - The BEA lists residential proxies ($5–12/GB) as the answer to bot detection. It also records that "Owner-Mac routing defeated one Cloudflare block" and "Residential IP… got through" for Paragon.
  - WORKFLOW_KNOWLEDGE records that BC MLS and Paragon rules "prohibit scraping and automated extraction".
  - Even so, OTD-03 recommends a "per-site exception" for Paragon through the owner's Mac.
  - WORKFLOW_KNOWLEDGE's own recovery rule is "stop rather than circumvent a block". Routing an AI-driven session through a residential IP to get past a Cloudflare 403 is a form of circumvention.
- **Operational consequence:**
  - Once browser execution is authorized, no binding control would stop a workflow from using proxies or owner-device routing to defeat a site's automation block.
  - Nothing would stop automated extraction from a source whose terms forbid it.
  - This exposes the owner's licensed accounts (REALTOR/Paragon, Craigslist) to suspension, plus contractual and regulatory risk.
- **Recommended correction:**
  - Raise "site-policy compliance" into §6 as an owner-binding requirement drawn from t3u §5. It is a control the owner has already required, not a new decision.
  - Wording to propose: each workflow definition records a site-policy determination before activation. No step may use proxies, IP rotation, residential or owner-device routing, CAPTCHA solving or fingerprint evasion to get past a block or an automation restriction. A block means stop, then the owner performs the step or a licensed API is used.
  - Remove the proxies as a compatibility remedy, or label them excluded.
  - Restate OTD-03 so that it shows the Paragon use case conflicts with the recorded BC MLS terms. Put it to the owner and director as a conflict, without a recommended exception.

## GOV-R2-002: The browser and Owner-Mac paths can reach production governance consoles, and no control excludes them

- **Severity:** High
- **Affected:**
  - GOVERNANCE §6, which says "The owner-Mac route is a separate, high-privilege exception that needs its own authorization".
  - BX-2 (permitted sites).
  - BEA §3 Owner-Mac row and §4 "Blast radius".
  - OTD-03 and OTD-05 (owner-Mac hand-off for re-authentication).
- **Requirement:**
  - RCA#169 §5: "Do not request Clayton's login credentials or an unrestricted authenticated browser session."
  - RCA#828 §3, the READ-ONLY-UI boundary created after the D9 incident, where an agent clicked "Save changes" during a read-only ruleset inspection.
  - RCA#663 R6: administrative exposure, where the owner's sessions can modify rulesets.
  - RCA#162 item 8: agents must not "bypass established authorization gates".
- **Evidence:**
  - The owner's Mac is also the channel used for owner-UI ruleset and Vercel reads (PROJECT_STATE: "owner Mac read 09:16–09:17Z").
  - The BEA notes that an agent there "sits next to… every signed-in session", but the governance text treats this only as a generic "high-privilege exception".
  - No BX control says that browser workflows may never navigate to GitHub, Vercel, Supabase, the WAF, DNS or the registrar, Google Workspace admin, or the password vault.
  - The D9 incident shows a browser agent can trigger a mutation control even when it is told to stay read-only.
- **Operational consequence:**
  - A prompt-injected or misrouted AI browser step, on a cloud profile or on the owner's Mac, could reach consoles where it can change rulesets, aliases, the WAF or credentials.
  - Matrix rows 9, 13 and 16, GOV-M10 and READ-ONLY-UI would then be bypassed by an action class (rows 17 and 18) that was never meant to include them.
- **Recommended correction:**
  - Add to §6, as derived from RCA#169 §5 and RCA#828 §3, that browser workflow definitions may not include production-control or identity consoles in their allowlists. Any such interaction stays a row 1b, 9, 13 or 16 action under READ-ONLY-UI.
  - Record in OTD-03 and OTD-05 that any owner-Mac relay needs an isolated browser profile with no governance-console sessions, and send that to the owner and director for a ruling. Do not choose the answer here.

## GOV-R2-003: The merge preflight, the GO content and post-merge verification are incomplete against the source rulings

- **Severity:** High
- **Affected:**
  - GOVERNANCE §5 rows 7a and 7b.
  - The "GO" control in §3.
  - §5.1, which says it is "compiled from existing controls; nothing new".
- **Requirement:**
  - RCA#737 §2–§6 and RCA#759 §2–§6 define the full Operation A and B content.
  - RCA#905 §3–§5 re-applied it to PR #8: "Retain separate operation-specific preflights and explicit coordinator GO", and "the existing required verification sequence".
  - RCA#670 §4A and RCA#828 §2 and §4 add further checks.
- **Evidence.** §5.1 and rows 7a and 7b leave out these binding items:
  - **Preflight:**
    - PR ready, open, unmerged and **mergeable through the normal merge method** (RCA#737 §4A).
    - Checks associated with the accepted candidate **and the applicable tested merge state** (RCA#737 §4C, RCA#759 §3).
    - The **candidate Preview deployment READY** and matching the candidate (RCA#737 §2, RCA#759 §3, RCA#905 §3).
    - "No unexpected commit, deployment, **workflow run, permission or configuration change**" (RCA#759 §3).
    - The **accepted integration permission baselines** unchanged (RCA#670 §4A). These are the installations 120608559 and 145561794 (RCA#663 §2, RCA#659 §2).
    - The A5 recovery plan and R7 acceptance **remain valid** (RCA#737 §4F; Q-27 only asks about scope).
    - Ruleset **History shows no new version** (RCA#828 §2, §4).
    - containment-production-main's existing settings, including the Copilot approval setting (RCA#670 §4B), and the condition that force-push protection is enforced through 28522230 (RCA#828 §2).
  - **GO content** (RCA#759 §4): the preflight completion timestamp, the **expiry timestamp**, confirmation that all conditions MATCH, owner authorization recorded, and exactly one normal merge permitted. Re-issue GO on expiry. The "GO" row names none of this.
  - **Required content of the merge authorization** (RCA#737 §3, RCA#759 §2):
    - expected automatic main CI and production-target deployment;
    - no ruleset modification or bypass;
    - no additional repository writes;
    - the existing recovery procedure and R7;
    - **no standing emergency recovery authority**.
  - **Post-merge verification** (RCA#737 §6, RCA#759 §6):
    - parent SHAs;
    - `production` unchanged;
    - Auto-assign still Disabled;
    - WAF and all three probes, with `x-vercel-mitigated: deny`;
    - deployment identity, source SHA and terminal status;
    - no unexpected branch or workflow change;
    - stop if automatic CI or deployment is still unresolved after the authorized observation window.

    Row 7b evidence lists only the merge SHA, tree, CI, GOV-M9 and the alias.
- **Operational consequence:**
  - A fresh coordinator using only the masters, which is the basis of the claimed context savings, could issue a GO with no expiry, and could merge without checking mergeability, the candidate Preview or the integration baselines.
  - That coordinator could also close post-merge verification without the production-branch, Auto-assign or WAF checks, and authorize without the "no standing recovery authority" clause.
- **Recommended correction:**
  - Add a §5.1 "merge (rows 7a/7b)" block that lists the items above with their RCA citations.
  - Add a "GO record" definition, an "authorization must state" list and a "post-merge verification" list to row 7b.
  - If any item is judged PR #7-specific, mark it as such and send it through Q-5. Do not drop it.

## GOV-R2-004: Preview configuration is classed as shared non-production even though Preview holds shared production credentials

- **Severity:** Medium
- **Affected:**
  - GOVERNANCE §5 row 8 ("Test project, test DB, migration, Preview config | SH").
  - The environment definition "SH = shared non-production (… Preview config)".
  - The PREVIEW row in §4.
- **Requirement:**
  - RCA#247 §7: shared credentials are deferred remediation risks, and "No credential rotation, permission changes or authentication changes are authorized".
  - RCA#169 §9 keeps "Preview credential separation" as a separate authorization gate.
  - SECRETS and DELEGATE (RCA#162 items 3–9).
- **Evidence:**
  - The package states elsewhere that "Preview shares production credentials".
  - Row 8 still puts Preview configuration under SH, owner per operation, with no DELEGATE or SECRETS conditions, no rollback plan documented beforehand, and no shortest-expiry rule.
  - Row 16, which carries those conditions, is limited to PR.
  - "Preview credential separation" is not named anywhere in the matrix as its own gated operation.
- **Operational consequence:**
  - A change to Preview environment variables or deployment protection, which touches production secrets, could be authorized under the lighter row 8 regime.
  - Credential-separation work could be started without the separate gate RCA#169 requires.
- **Recommended correction:**
  - Until Preview isolation is verified, classify Preview environment variables, secrets and deployment protection as PR under rows 16 and 9, with DELEGATE and SECRETS.
  - Add "Preview credential separation" as a named operation that needs its own authorization (RCA#169 §9).
  - Keep row 8 for genuinely isolated test resources (D-D).

## GOV-R2-005: The PS-1 scope covers row 6 (workflow, dependency and generator changes), and its conditions are incomplete

- **Severity:** Medium
- **Affected:** GOVERNANCE §5.2 PS-1; matrix rows 3 and 6.
- **Requirement:**
  - RCA#659 §3 (R5: potential modification of CI verification logic; all `.github/workflows` changes need explicit scope authorization and independent diff review).
  - RCA#663 R6.
  - RCA#793 §6, which required an independent diff review before pushing.
  - RCA#643 §3: H6 is deferred.
- **Evidence:**
  - PS-1 would replace FRESH-15 for "rows 2–6". Row 6 covers workflow, dependency, lockfile, OpenAPI, generator and harness changes.
  - A pushed workflow change runs on that push, before the merge-time WF-REVIEW.
  - PS-3 rightly excludes `.github/workflows/**`, but PS-1 does not.
  - PS-1 condition (b) relies on Preview builds being "disabled under an accepted baseline (H6)". H6 is deferred hardening, and adopting it is a Vercel settings change (row 9) that is not authorized.
  - PS-1 also adds no pre-push scope or digest check, which is the step that protects a push into the shared-credential Preview environment.
- **Operational consequence:**
  - If PS-1 were accepted as worded, pushes that change CI logic or dependencies could go out with less preflight than today.
  - Condition (b) could be read as permission to change Vercel settings.
- **Recommended correction:**
  - Exclude row 6 from PS-1, as PS-3 does.
  - State that condition (b) needs a separate row 9 authorization.
  - Add a per-push check that the diff is within scope and the digests match.
  - All three changes tighten the proposal. PS-1 stays a proposal.

## GOV-R2-006: PS-5 proposes closing GOV-A4 and A6 without naming the later rulings that re-retained A1–A6, and drops A4 checklist items

- **Severity:** Medium
- **Affected:** GOVERNANCE §5.2 PS-5, GOV-A4 and GOV-A6 rows, and CLARIFICATION_REQUEST item 6.
- **Requirement:**
  - After PR #7 closed, the director said "Retain … A1–A6" in RCA#782 §2, RCA#793 §5, RCA#797 §8 and RCA#820 §6.
  - The RCA#643 A4 checklist covers:
    - classic branch protection;
    - availability and source selection of the required checks;
    - actual installed App permissions;
    - Deployment Checks;
    - protection-bypass-secret _presence only_.
- **Evidence:**
  - PS-5 cites only RCA#643, and treats A4 and A6 as PR #7-bound.
  - It carries over only the STOP clause (as CONFIG-STOP), the Ignored Build Step and the secret clause.
  - §5.1 does not check classic branch protection, App installation baselines, Deployment Checks or bypass-secret presence.
- **Operational consequence:** if PS-5 were accepted on its current record, the director would not see that four later rulings explicitly kept A1–A6, and several A4 inspection items would disappear without being retired on purpose.
- **Recommended correction:**
  - Cite RCA#782 §2, RCA#793 §5, RCA#797 §8 and RCA#820 §6 as the supersession targets.
  - List each A4 checklist item with its successor control, or mark it "retired, needs ruling".
  - PS-5 stays a proposal.

## GOV-R2-007: The authority hierarchy places this draft's own sections at Tier 3

- **Severity:** Medium
- **Affected:** GOVERNANCE §1, Tier 3 row ("§3 to §6 of this document"), against the banner ("This is Tier 5 consolidated guidance").
- **Requirement:**
  - t1u §4: "A consolidated document must not silently override a binding requirement."
  - t1u §12 and t3u §20: existing governance stays binding until its replacement is accepted.
- **Evidence:**
  - §3 to §6 contain paraphrases and labelled interpretations, for example:
    - GOV-A2 "Applied to every merge into main: this is an interpretation";
    - FRESH-15 "now retained for all governed operations";
    - row 1b's composite rule.
  - Naming these sections Tier 3 gives coordinator text the same rank as the source authorizations and live rulesets. That contradicts the document's own Tier 5 status, and Rule 1 ("A Tier 5… document that contradicts Tier 1–4 is wrong").
- **Operational consequence:** where a paraphrase differs from its source, a coordinator could treat the paraphrase as effective governance and resolve the conflict the wrong way. Several such differences are listed in this report (003, 006, 015, 016).
- **Recommended correction:**
  - Define Tier 3 as the source authorizations, the governance rulings' operative text and the live rulesets.
  - Describe GOVERNANCE §3 to §6 as a Tier 5 index to them, both now and after acceptance. Accepted PS text would be recorded through DECISION_REGISTER.
  - Keep the interpretation labels.

## GOV-R2-008: Browser rows 17–20 are misreferenced and incomplete

- **Severity:** Medium
- **Affected:** GOVERNANCE §5 rows 17, 18 and 19; BX-4.
- **Requirement:**
  - t3u §13 requires "Workflow-specific authorization", "Business-write controls" and "External communication controls".
  - ADR-014, as cited in MVA §4, requires a software check on every property write.
  - RCA#797 D-D: before an environment is authorized, a minimal-infrastructure proposal must cover projects, costs, authentication boundaries, automatic deployment controls, protection of existing routes, disabled side effects, credential isolation and teardown, and must distinguish a public endpoint from a private one.
  - RCA#865 §2: no "external hosting… new credentials… or additional infrastructure… without separate authorization".
  - Row 11b covers financial commitment.
- **Evidence:**
  - **Row 18** applies "rows 11b and 6 controls". Row 6 is the code, workflow and dependency row. "Modify business records" belongs under row 11a (live business-data write, "Reconcile before any retry") and the ADR-014 checks, and neither is referenced.
  - **Row 19** applies rows 16 and 9 but leaves out:
    - row 8 and the D-D proposal content;
    - the provider subscription as a financial commitment (OTD-01 mentions "owner (billing)");
    - a privacy and third-party-processor review.
  - **Rows 17–20** give no authorizer form "when authorized": per workflow activation, per run, or per site. They also give no preflight, attempt or evidence fields.
- **Operational consequence:** when browser execution is authorized, business-record writes by a browser could be judged against code-change controls, and provider provisioning could go ahead without the D-D-style infrastructure proposal or billing approval.
- **Recommended correction:**
  - Change row 18 to cite rows 11a, 11b and 16, plus ADR-014.
  - Add row 8 and D-D, the RCA#865 §2 boundary and owner billing approval to row 19.
  - In rows 17–20, mark the authorizer, preflight, attempt and evidence fields "to be defined by ruling (Q-31 or OTD-20)" instead of "—", so the gap is visible rather than empty.

## GOV-R2-009: The kill-switch levels have no action class

- **Severity:** Medium
- **Affected:**
  - GOVERNANCE §6 BX-7 and the proposed three-level kill switch.
  - Row 20.
  - Q-31.
  - BEA §2 row 13.
- **Requirement:**
  - t3u §13 requires "Emergency termination" and "Access revocation".
  - BX-7 requires the switch to be "available and tested before any live pilot".
  - Rows 9 and 16 cover production flags, environment variables and credentials.
- **Evidence:**
  - Level 1 is "a global and per-workflow Core flag". If it is an environment variable or setting, flipping it in production is a row 9 or row 16 action, which needs per-operation owner authorization and FRESH-15.
  - Row 20 permits only "stopping one's own execution". It is unclear whether a global stop, or the Android "stop task", falls under that.
  - Q-31 covers only the credential and session revocation runbook.
  - Testing a kill switch before a pilot is itself a production action with no class assigned.
- **Operational consequence:**
  - In a live prompt-injection incident, the fastest containment step could be held behind a per-operation authorization and a 15-minute preflight.
  - Alternatively, a coordinator could flip a production flag by treating it as "stopping its own execution". Both outcomes are undesirable.
- **Recommended correction:**
  - Widen Q-31 to cover each kill-switch level: its action class, who may trigger it, any pre-authorized runbook, and how it is tested in isolation.
  - Do not resolve this in the masters.

## GOV-R2-010: The budget-extension path conflicts with BX-5 and the U-5 caps

- **Severity:** Medium
- **Affected:**
  - BEA §2 row 14: "Exceeding one moves the task to `awaiting_approval` (a budget-extension approval) or `failed`".
  - GOVERNANCE BX-5: "Hitting a limit means stop and report".
  - OPTIMIZATION §5 ("may not… raise limits").
  - PSS-9 and OTD-15.
- **Requirement:**
  - RCA#797 U-5: separate AI safety-limit approval before any AI-enabled pilot.
  - PSS-9 says loop caps must be "approved before any AI-browser run".
- **Evidence:** the annex adds a run-time owner approval that raises a limit mid-task. Nothing says whether that approval is bounded by the director-approved U-5 caps.
- **Operational consequence:** a per-task approval tap on Android could take spending, token or step use past the approved safety ceilings, and an injected page could induce repeated extension requests.
- **Recommended correction:**
  - Align the annex with BX-5.
  - Add to OTD-15 an explicit question on whether any run-time extension is allowed at all, and if so whether it must stay within the approved ceiling.
  - Until that is ruled, a limit means stop.

## GOV-R2-011: Telemetry and retention conflicts with D113, D114 and D115 are not fully escalated

- **Severity:** Medium
- **Affected:**
  - THT §1, §3, §5 (the "Provider-side retention must also be configured or minimized" note) and step traces.
  - OPTIMIZATION §1 (step-trace hashes as signals).
  - BEA §3 (provider recordings).
  - CLARIFICATION_REQUEST item 21.
  - GOVERNANCE §6.
- **Requirement:**
  - DATA_RETENTION / D113: telemetry is "short-lived", and "must never be promoted into… training data, or a structured learning signal".
  - D114: never in any telemetry, log, metric or error payload: "Task notes and summary text", "raw provider error bodies", OAuth tokens.
  - D115: "No behavioural analytics, session replay, or commercial tracking vendor is authorized".
  - ADR-021: "Forbidden by default: … tenant records".
  - RCA#813 §5: no screenshots or raw client information for optimization.
  - t3u §12.
- **Evidence:**
  - **(a)** OTD-11 and PSS-5 frame D113 only as an "is the app working" scope question. They leave out the explicit ban on promoting telemetry into a _structured learning signal_, which is what OPTIMIZATION §1 does.
  - **(b)** Step traces are reclassified as "reusable workflow knowledge", kept "while in use". That puts them outside the telemetry retention rule without a ruling, and URL paths can carry tenant data (for example addresses).
  - **(c)** D115 bans session replay, yet provider recordings are only to be "configured or minimized". They are not a mandatory "disabled" provider-selection criterion in OTD-01.
  - **(d)** The cloud provider will process client personal data: signer names and e-mails, SMS recipients. No third-party-processor or forwarding-boundary assessment is listed.
  - **(e)** D114's ban on summary text and raw provider error bodies is not carried into a control on `instructionSummary` or on browser and site error capture.
- **Operational consequence:** the first release, which must include telemetry, could be built with designs that break D113, D114 or D115, or that extend client-data processing to a vendor, with no ruling ever requested.
- **Recommended correction:**
  - Add (a) to (e) to CLARIFICATION_REQUEST item 21 and OTD-11, OTD-12 and OTD-13, as conflicts for the owner and director to decide.
  - Make "provider recordings disabled and provider data retention controllable" a selection criterion in OTD-01.
  - Add a BX row that applies D114 and D115 to browser execution.

## GOV-R2-012: Persistent browser profiles and cookies are not classified as credentials

- **Severity:** Medium
- **Affected:**
  - GOVERNANCE BX-3.
  - Rows 16 and 19.
  - BEA §2 rows 3 and 4, and §3: Browser Use "Profile Sync copies selected local cookies", and Contexts or Profiles held by the provider.
  - OTD-05 ("manual cookie import").
- **Requirement:**
  - t3u §20: no "Credential transfers".
  - t3u §12: do not retain "authentication tokens".
  - SECRETS, DELEGATE, ADR-019 (server-side only, rotation and revocation, audit).
  - D114 (OAuth and session tokens).
- **Evidence:**
  - The BEA describes the owner's site sessions held at the provider, and copying cookies from the owner's own browser into the cloud, as neutral product features.
  - BX-3 says sessions are "isolated", but nowhere is a persistent profile or cookie jar declared to be a credential for the purposes of SECRETS, row 16 or 19, revocation and audit.
- **Operational consequence:**
  - Exporting the owner's signed-in sessions (Google, Dropbox Sign, REALTOR) to a third party could be treated as configuration rather than a credential transfer.
  - That would take it outside rows 16 and 19 and outside revocation planning.
- **Recommended correction:**
  - State in BX-3 that session cookies, browser profiles and contexts are credentials.
  - Creating, importing or syncing them is a row 19 action, and revoking them is a row 16 or row 20 action.
  - Mark cookie sync or import from the owner's personal browser as excluded until ruled under OTD-05.

## GOV-R2-013: Approval binding for browser gated steps leaves a time-of-check to time-of-use gap

- **Severity:** Medium
- **Affected:**
  - MVA §3 item 4: AI browser is "never the executor of a gated step unless the step is re-confirmed by a deterministic check".
  - MVA §4 approval flow, steps 2–6.
  - BEA §5 item 3 ("where practical" deterministic click).
  - GOVERNANCE BX-4.
- **Requirement:**
  - t3u §13: "A browser agent must not be able to circumvent approval requirements simply because it can interact with a website."
  - RCA#797 D-C requires "strict approval binding".
- **Evidence:**
  - The token binds Core's snapshot `payloadHash`. In a browser, what actually gets sent is the live form state on the page.
  - Injected content or site behaviour could change recipients or content between the approval and the click. The design does not require the on-page payload to be re-read and matched immediately before the click.
  - MVA §3 item 4 lets the AI execute a gated step if it is "re-confirmed", and does not say whether that confirmation comes before or after the step. For a send, a check after the fact cannot undo anything.
- **Operational consequence:** an approved send could go out with payload content the owner never approved, while Core records it as approved.
- **Recommended correction:**
  - Require a deterministic read of the on-page payload immediately before the gated action, with a hash match against the approved payload. A mismatch invalidates the approval.
  - State that the AI never performs a gated click.
  - Put both in BX-4 as the means of meeting t3u §13, and test them in the scenario suite.

## GOV-R2-014: The fallback first slice conflicts with the row 1b limits on live data

- **Severity:** Medium
- **Affected:**
  - ACTIVE_DEVELOPMENT_PLAN §5 and PRODUCT_ROADMAP §3, which give the fallback as "a read-only Dropbox Sign status check on the owner's account".
  - OTD-06.
  - GOVERNANCE rows 1b and 17.
- **Requirement:**
  - Row 17 applies "row 1b where live data is involved".
  - Row 1b allows "Aggregate or counts only. No personal records".
  - The sources behind it are RCA#247 §3, RCA#517 §5 and RCA#296 §3.
- **Evidence:**
  - A status check on signature requests reads live business records with personal data: signer names, e-mails and document titles.
  - The plan presents this fallback as low risk and does not flag that it needs a scope ruling. A Dropbox Sign session for the owner would also need provisioning under row 19.
- **Operational consequence:** if the recommended slice is not available, the fallback slice could be authorized without anyone noticing that the current read rules forbid its output.
- **Recommended correction:**
  - Flag in OTD-06 that the fallback needs a scope ruling under rows 1b and 11a, or else a defined privacy-safe output such as counts by status, plus row 19 provisioning.

## GOV-R2-015: PM repository rules are not carried into the feature-branch and local rows

- **Severity:** Medium
- **Affected:**
  - GOVERNANCE §5: the FB environment definition, rows 2–6, and PS-1 to PS-3.
  - §4 PMC-A1.
  - §3 PM-REL.
- **Requirement:**
  - RCA#296 §5: "before any future PM merge or implementation involving this repository, establish an appropriate repository protection and production release policy. Do not assume that Communicator's branch model or deployment behaviour applies to PM."
  - RCA#296 §1: PM production and main are aligned, and main is unprotected.
  - RCA#309 §1: "Before any future PM repository push, merge or workflow modification, require verification of the workflow state **and establish intentional disablement without unnecessary reactivation**", with the residual risk that "future repository activity may affect the inactivity-disabled state".
  - RCA#277 §1.
- **Evidence:**
  - PM main and PM production are correctly counted as PR. But rows 2–6 do not mention PM-REL, which forbids any PM implementation at present.
  - The FB definition ("each push may create a Preview deployment") is Communicator behaviour.
  - On an unprotected PM main, an "ordinary push" can itself be a production deployment.
  - PMC-A1 keeps "Verify before any PM push…" but drops the "establish intentional disablement" clause and the residual risk.
- **Operational consequence:** a coordinator reading the matrix could treat PM local or branch work as an ordinary row 2 or 3 action, possibly under PS-1 or PS-3 if they are adopted, with no PM release policy and with a branch model that does not apply to PM.
- **Recommended correction:**
  - Add "PM: blocked by PM-REL; Communicator FB semantics do not apply" to rows 2–6, and say that PS-1 to PS-4 do not cover PM.
  - Restore the full RCA#309 clause and the residual risk in PMC-A1.

## GOV-R2-016: The production-read row (1b) leaves out source qualifiers and labels one tightening as sourced

- **Severity:** Low
- **Affected:** GOVERNANCE §5 row 1b.
- **Requirement and evidence:**
  - RCA#169 §2: report flags as "enabled, disabled, absent or indeterminate, including its applicable environment", and "Do not treat an absent flag as disabled without verifying the application's default behaviour".
  - RCA#296 §3: "Do not query the production database solely to investigate this theoretical possibility".
  - RCA#247 §2 and RCA#517 §5: no worker calls and no `CRON_SECRET` use.
  - None of these is in row 1b.
  - RCA#162 item 1 says "Read-only inspection may proceed within existing authorized access". Row 1b's "Owner per operation" for settings and ruleset UIs is therefore stricter than that general rule. It matches the specific rulings for the DB and flags (RCA#169 §2, RCA#247 §3), but it is not labelled as conservative for settings and ruleset reads.
- **Operational consequence:**
  - Flag reads could misreport "absent" as "disabled", and DB reads could be run without a proportionate reason.
  - The basis of the settings-read gate, on which the GOV-M9 cadence depends, is unclear.
- **Recommended correction:** add the qualifiers with their citations, and label the owner-per-operation rule for settings and ruleset UI reads as a conservative interim rule (Q-9), or cite its source. Do not relax it.

## GOV-R2-017: PREVIEW states a reported assessment as fact

- **Severity:** Low
- **Affected:** GOVERNANCE §4 PREVIEW, and the FB environment note in §5.
- **Requirement:**
  - EVIDENCE (VERIFIED, REPORTED, INFERRED, UNVERIFIED labels).
  - RCA#247 §7 ("Record shared credentials… Do not claim complete Preview isolation").
- **Evidence:**
  - The ruling accepts "the existing assessment" and records "shared credentials" as a risk. "Preview shares production credentials" is that coordinator assessment, but it carries no label and does not say which credentials.
  - ADR-015 states "Preview deployments are not production", and nothing reconciles the two statements.
- **Operational consequence:** small. The conservative reading is the right one, but a coordinator cannot tell which systems a Preview build can reach.
- **Recommended correction:**
  - Label the statement REPORTED and name the record.
  - List the credential classes if the record has them.
  - Note the reconciliation with ADR-015 (Preview is not the production _target_, but it shares credentials).

## GOV-R2-018: §5.1 item 4 gives no expected values for the Vercel settings

- **Severity:** Low
- **Affected:** GOVERNANCE §5.1 item 4 ("Ignored Build Step at baseline"); PROJECT_STATE ("Ignored Build Step Automatic, Skip deployments Enabled", R).
- **Requirement:** RCA#643 A4 ("Ignored Build Step MUST be included in the… preflight"); M5 ("default Ignored Build Step").
- **Evidence:**
  - The baseline value is not stated in the masters.
  - "Skip deployments Enabled" appears in PROJECT_STATE without saying whether it is part of the baseline, or how it affects Preview creation (which matters to PS-1).
- **Operational consequence:** a fresh coordinator cannot judge MATCH or MISMATCH on item 4 without opening other records.
- **Recommended correction:** state the expected values and their source records, and say whether "Skip deployments" is part of the baseline.

## GOV-R2-019: GOV-M9 leaves out the "no new monitoring" clause and the History check

- **Severity:** Low
- **Affected:** GOVERNANCE §3 GOV-M9 and §5.1 item 2.
- **Requirement:**
  - RCA#663 M9: "Use existing read-only mechanisms. No new monitoring software or scheduled jobs are authorized."
  - RCA#828 §2 and §4: ruleset History must show no new version, and "A new ruleset version, even if… identical, must be escalated".
- **Evidence:**
  - GOV-M9 has the cadence, but not the restriction on monitoring software or scheduled jobs.
  - The History-version check sits only in READ-ONLY-UI, not in the §5.1 checklist.
  - PSS-4 deals with RCA#813 §5 monitoring, not with M9's separate restriction.
- **Operational consequence:** a ruling on PSS-4 could be read as allowing automated ruleset monitoring, and the History check could be skipped in preflights.
- **Recommended correction:** add both clauses with citations.

## GOV-R2-020: The GOV-A5 summary leaves out recovery-execution clauses

- **Severity:** Low
- **Affected:** GOVERNANCE §3 GOV-A5 and row 10.
- **Requirement:**
  - RCA#707 E2: "Do not execute a fallback while the outcome of the preceding operation is uncertain."
  - RCA#707 E3: Auto-assign must be confirmed Disabled for recovery acceptance; stop if it is enabled or cannot be verified.
  - RCA#707 E5: Current-production identity must equal the pinned deployment; any divergence is escalated, with "no additional corrective writes".
- **Evidence:** row 10 cites "REC-E1–E5" without the text, and these clauses are not in the masters. They are what governs during an incident, which is when a coordinator is least likely to open source files.
- **Recommended correction:** add the three clauses, condensed, to GOV-A5.

## GOV-R2-021: The optimizer's branch drafting is not mapped to a matrix row

- **Severity:** Low
- **Affected:** OPTIMIZATION_STRATEGY §5 ("draft a candidate deterministic script for human review in a branch").
- **Requirement:**
  - Row 3, PREVIEW, and ENGINEERING_WORKFLOW ("Committing and pushing happen only when the user explicitly asks").
  - The Rocket Dev boundary.
- **Evidence:** a pushed branch creates Preview deployments that share production credentials. The text does not say this is a row 3 action that needs owner WP authorization plus GO.
- **Recommended correction:** cite row 3 and PREVIEW, and state that automated optimization never creates branches or pushes on its own.

---

## Checks with no defect found

- **PS-1 to PS-5 stay proposals.** All five are marked "none is in force". OPEN_QUESTIONS (Q-1 to Q-5, Q-21) and CLARIFICATION_REQUEST item 6 send them for a ruling. No master applies them as current practice. The "No proposal relaxes…" statement is accurate: GOV-A4 and A6 are deliberately left off that list.
- **Browser execution is not authorized anywhere.** This is consistent with t3u §20 in GOVERNANCE rows 17–20, PRODUCT_ROADMAP §2, ACTIVE_DEVELOPMENT_PLAN §5, PROJECT_STATE and every annex banner.
- **BX-1 (untrusted content), BX-4 (read versus consequential, "Being able to click is never approval"), BX-6 and BX-9 match t3u §4, §11 and §13.**
- **The FB note says pushes create Preview deployments sharing production credentials, and PS-1's rationale was corrected.** This is consistent with RCA#247 §7. GOV-R2-017 covers labelling only.
- **The following are carried correctly:** row 7b "no rerun, redeploy or config change" after a post-merge failure; normal merge only; no source-branch deletion; GOV-A1 explicit SUCCESS; FRESH-15 cited in RCA#637, 643, 663, 707 and 782.
- **The following are carried correctly:** HISTORY, RETRY-AFTER, DELEGATE, READ-ONLY-UI, WF-REVIEW, ENV-GUARD, VERBATIM, DATA-ISO, and the APK row 12 (RCA#797 §5).
- **No control was found silently relaxed in force.** The relaxation risks are confined to proposals (005, 006) and to classification or reference errors (004, 008, 015).
