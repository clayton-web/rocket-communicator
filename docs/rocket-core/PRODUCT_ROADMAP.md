# Product Roadmap

> **Level 2.** Responsibility: strategic sequence; it authorizes nothing. Load for roadmap or workflow-design work. Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). EDD-n rulings are repository-effective from the WP-GOV-2-IMPL merge (PR #9, `8bc5925`; director ruling t184u R3), except items marked "in principle" or "proposed". Restates owner strategy by reference; authorizes nothing (t3u §20, t5u §16). PSS dispositions: DECISION_REGISTER §3.

## 1. Product roles

- **Rocket Communicator** is the existing native Android app and the primary personal interface. It covers instructions, clarification, confirmation, progress, approvals, results, outstanding tasks and on-demand reports (t3u §4).
- **Rocket Core** is the central orchestration layer (t3u §4; MASTER §1–§4).
- A future, possibly reduced-feature commercial PWA is kept distinct from the richer personal Android app (t3u §4, §17; ADR-012).

## 2. Development sequence (t3u §3; browser-first direction accepted, EDD-03; milestones A–D, EDD-15)

| #   | Step                                                                                                                                                                                                                       | Status                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Conversational connectivity between the Android app and Rocket Core                                                                                                                                                        | Planned. Not authorized                                                                                                             |
| 2   | A secure, independently callable, server-hosted browser execution capability                                                                                                                                               | Planned. Assessment in `strategy/BROWSER_EXECUTION_ASSESSMENT.md`. Not authorized: no provisioning, credentials or live browser use |
| 3   | First useful browser workflow initiated from Android, reached through milestones A (synthetic demonstration) and B (permitted read-only source); then C (authenticated) and D (consequential) (ACTIVE_DEVELOPMENT_PLAN §2) | Planned                                                                                                                             |
| 4   | Activate the four priority workflow categories                                                                                                                                                                             | Planned                                                                                                                             |
| 5   | Progressively add direct APIs, deterministic software and browser automation                                                                                                                                               | Planned                                                                                                                             |
| 6   | Expand contextual intelligence, PM integration, memory and autonomy                                                                                                                                                        | Planned                                                                                                                             |
| 7   | Keep improving cost, speed, reliability and function from operational evidence                                                                                                                                             | Continuous                                                                                                                          |

- **Coordinator-first refinement (EDD-31, EDD-33; t162u §2–§3; owner t163u).** A minimal Core Coordinator (ARCHITECTURE_GUIDE §2 'Coordinator') is built alongside steps 1–3, not ahead of them, and is first validated by the read-only development-assignment capability. It is never a prerequisite for Android connectivity or the first browser workflow. Documentation is then refined incrementally from coordinator operational evidence (EDD-36). Product priorities are unchanged: Android interface, browser-first, the four categories, mandatory telemetry and on-demand reporting, in parallel where safe.
- **Goal.** Usable functionality as early as safely possible.
- **Not prerequisites for the first browser workflow:** comprehensive APIs, full PM functionality, or four separately built agents (t3u §3).
- **Planning targets** (t3u §16) are **provisional** planning tools. They are not deadlines, waiting periods or STOP conditions (launch baseline below, EDD-55). The 6–10-week pilot figure is not a commitment (EDD-29). Recalculated estimates: Phase G resolution package §7.
- **Execution preference** (t3u §5): (1) direct APIs, (2) deterministic software, (3) deterministic browser automation, (4) AI browser. Browser execution may stay permanent where no API exists. **Clarification (Steps 5–7 package §2 C-9; owner signature Clayton Beckler, Thursday Dec 10, 2026, 9:00 AM PT; Director ruling t88u, Dec 10, 2026, 1:20 AM PT, accepted the package).** Recorded as a clarification of the four-level preference. Five levels: (1) Existing software and APIs. (2) Registered utilities, scripts and restricted commands. (3) Deterministic browser automation. (4) AI-assisted browser operation. (5) Separately authorized general desktop interaction. Level 5 is outside Steps 5–7.
- **Strategic complement, not a supersession (t247u A1.2; DECISION_REGISTER §2d EDD-49).** Director formulation t247u; owner ratification (DOC-1); not operational authorization. A three-tier view (deterministic software and APIs; specialized or hybrid capabilities; general-purpose browser and computer interaction) complements the four-level preference above. Deterministic browser automation remains deterministic execution. Specialized AI and hybrid capabilities are capability-selection considerations. The four-level preference is unchanged by that complement. Five levels on the execution-preference bullet are the Dec 10, 2026 clarification (package §2 C-9); level 5 is outside Steps 5–7.
- **Frontier Development (t247u Part F; EDD-48; same label).** Short-to-medium term: a broad general-purpose digital operator for ordinary authorized computer tasks, not a predetermined set of specialized applications. General-purpose interaction supports authorized execution and discovery of unfamiliar software, procedures, integrations and automation opportunities. Repeated valuable tasks should move toward deterministic software, APIs or specialized hybrid capabilities. Sequencing stays coordinator-first, Android-first and browser-first. Browser interaction is the current implementation priority. Broader computer interaction is a longer-term capability and needs demonstrated need plus separate authorization. Long-term adaptive operational intelligence (composition, discovery, organizational and goal-driven intelligence, proactive improvement, cross-domain transfer, authorized observational learning, simulation and controlled software maintenance) is a strategic opportunity, not an implementation commitment and not a new component, service, agent, database or phase.
- **Commercial direction (t247u Part F3; same label).** Preserve a path toward an adaptive multi-industry platform. Shared professional knowledge stays separate from private organizational and individual information. Confidential customer data, credentials, sessions and private records are not transferred across customers. Any shared publication or aggregate learning requires ownership, consent, privacy, validation and authorization. Prefer shared backend capabilities with personal Android and commercial PWA interfaces; feature parity is not mandatory. Commercial onboarding, billing, marketplaces and enterprise infrastructure stay deferred until justified.
- **Transition to operational experience (t247u Part I; same label).** The strategic architecture is sufficient for the current stage. Prefer building, operating, observing, learning and improving over further speculative architectural expansion. Preserve this sequence: (1) Core coordinator foundation, (2) secure Android conversational interaction, (3) general-purpose browser execution, (4) reliable task history, verification, telemetry and cost controls, (5) personal operational pilot, (6) priority professional capabilities and progressive deterministic optimization. Rocket Documents, Rocket Touchbase, Rocket Ad Generator and Rocket Research remain priority capabilities. Occasions to review, not gates and not waiting periods: an operational AI browser worker; multiple professional capabilities operational; a meaningful operational history. The task-count occasion (about the first 50–100 real tasks) is removed (launch baseline below, EDD-55).
- **Launch baseline and progressive optimization (owner direction, 2026-12-09; EDD-55).** Strategic direction. It does not override binding authorization, and it adds no component, service, agent, database or phase. Operative wording for this direction is this subsection. Other files point here. The four-level execution preference is unchanged by this 2026-12-09 direction. Five levels on the execution-preference bullet are the Dec 10, 2026 clarification (package §2 C-9); level 5 is outside Steps 5–7.
  - Prioritize broad, practical operational capability at launch over premature optimization. The §2 goal is usable functionality as early as safely possible.
  - Leverage existing AI models and computer operators, including Grok, wherever that is technically feasible, secure and economical. Whether Grok's browser can be called remains the open finding in `strategy/BROWSER_EXECUTION_ASSESSMENT.md` §1.
  - Rocket Core keeps ownership of knowledge, instructions, permissions, memory, learning and operational history (ARCHITECTURE_GUIDE §2 Records and Strategic layers; EDD-44; `deliverables/09-memory.md`). An external model or operator is not the system of record.
  - Use actual platform usage to identify inefficiencies and opportunities for improvement (EDD-41 (13)).
  - Proactively recommend improvements from task frequency, performance, reliability, cost and operational value (EDD-41 (12); signal derivation stays in `strategy/OPTIMIZATION_STRATEGY.md` §1–§2). Recommendations start whenever that evidence shows sufficient value, and they only recommend (BX-9; OPTIMIZATION_STRATEGY §5).
  - Progressively replace inefficient AI-driven operations with verified software, APIs and reusable capabilities where justified (Frontier Development above; execution preference above).
  - Preserve a consistent conversational experience on the Rocket Communicator interface (§1), whichever execution method runs underneath.
  - Avoid rebuilding existing capabilities unless there is a demonstrated benefit (EDD-41 (7); EDD-43).
  - **Evidence rule.** Estimates, including planning targets in this file and `strategy/FIRST_MILESTONE_AND_ESTIMATES.md`, are planning tools. They are not waiting periods, start gates or STOP conditions. Product progression and optimization use no arbitrary duration, task-count threshold, correction-cycle limit or optimization waiting period. The former review point of about the first 50–100 real tasks is removed. Expenditure limits (OD-3; EDD-53), security boundaries, permissions, operational timeouts, independent verification and signed restrictions stay as they are (GOVERNANCE_AND_SECURITY, including row 4; `reference/BROWSER_CONTROLS.md`), except that the Dec 10, 2026 OD-3 amendment (DECISION_REGISTER §2c) removes the US$0.50 per-task limit, the US$50 monthly AI limit and the fixed 25-step limit and puts no other AI spending cap in their place.
  - **Proportionate reliability and fault tolerance (owner direction, 2026-12-10; EDD-56).** Prefer useful capability over comprehensive fault tolerance at launch.
    - The owner accepts occasional recoverable failures, interrupted tasks, lost task progress, expired sessions and manual restarts where the consequences are minor.
    - Prevent unauthorized consequential actions, unintended duplicate actions and material data loss.
    - Prefer safe failure and simple manual restart over complex automated recovery where appropriate. This principle applies to current and future Rocket Core development decisions.
    - Do not overengineer persistence, redundancy, session recovery or infrastructure resilience without demonstrated operational value.
    - Evaluate an improvement by failure frequency, consequences, recovery effort, development cost and benefit. Add sophistication progressively from operational experience.
    - Existing security boundaries, expenditure controls and mandatory acceptance criteria stay as they are, except the later same-day OD-3 amendment (DECISION_REGISTER §2c), which removes the US$0.50 per-task limit, the US$50 monthly AI limit and the fixed 25-step limit and puts no other AI spending cap in their place. This bullet does not restore those removed limits.
- **Current sequence (same direction).** Distinct from the development-sequence table and from the transition sequence above. Local and $0. Steps 1–4 are authorized. Steps 5–7 are authorized by the owner signature of the Steps 5–7 Final Authorization Package §1 (Clayton Beckler, Thursday Dec 10, 2026, 9:00 AM PT; Director ruling t88u, Dec 10, 2026, 1:20 AM PT, accepted the package), on that package's terms (DECISION_REGISTER §2c). §1.10 items remain separately authorized. This file does not grant anything beyond that signature. Current status also: PROJECT_STATE.

| #   | Step                                                 | Authorization                                                                                   |
| --- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | Real Chrome in the S2 sandbox (`packages/s2-action`) | Authorized. Local. $0                                                                           |
| 2   | Computer-use model adapter                           | Authorized. Local. $0                                                                           |
| 3   | Android owner authorization                          | Authorized. Local. $0                                                                           |
| 4   | Postgres action history                              | Authorized. Local. $0                                                                           |
| 5   | Hosted runner                                        | Owner-signed Dec 10, 2026 (§1; DECISION_REGISTER §2c). §1.10 items remain separately authorized |
| 6   | Read-only live AI                                    | Owner-signed Dec 10, 2026 (§1; DECISION_REGISTER §2c). §1.10 items remain separately authorized |
| 7   | First consequential action                           | Owner-signed Dec 10, 2026 (§1; DECISION_REGISTER §2c). §1.10 items remain separately authorized |

Steps 1–4 are credential-free and use synthetic test keys only. Operational key enrollment, physical Android installation, and testing that requires owner participation must be explicitly coordinated with the owner. Steps 1–4 do not authorize steps 5–7, `reference/BROWSER_CONTROLS.md` rows 14–18, hosted execution or live model spend. Step 2 is an adapter outside the pure module (ARCHITECTURE_GUIDE §2 Module), not a second engine (EDD-12) and not step 6. Step 3 uses the existing approval path (ARCHITECTURE_GUIDE §2 Approvals). Step 4 is action history in the existing `core_` tables (ARCHITECTURE_GUIDE §2 Persistence and Records), not a new database. Step 5 stays a separate runner only if justified (ARCHITECTURE_DETAIL §4). On a MacBook the confined environment is provisionally Lima, with runtime portability preserved and Lima not an architectural dependency (EDD-57; guest target: [packages/execution-host/README.md](../../packages/execution-host/README.md)). VM restart and durable-queue/dedupe drills are mandatory for Step 5 and are not deferred to Docker retirement (EDD-62); the owner-attended sleep/wake drill is deferred to natural operational experience (EDD-76). Temporary fixture-only Postgres in Lima needs its own approval (EDD-63). Step 6 is live-model evaluation covered by that Dec 10, 2026 signature, on the package terms; §1.10 items, including any billing commitment, remain separately authorized (ACTIVE_DEVELOPMENT_PLAN §5 J4). Step 7 stays milestone D (ACTIVE_DEVELOPMENT_PLAN §2) and BROWSER_CONTROLS §0 row 17, covered by the same signature; §1.10 expanded permissions remain separately authorized. Local Chrome success is not Vercel compatibility (t184u R5).

- **Prior direction, superseded within scope** (EDD-03, EDD-04; PSS-1, 2, 3, 7, 8, 15 accepted in principle; their exact changes are stated in each implementing WP; until the accepted plan lands, the existing sequence binds):
  - RCA#813 §3–§4 and RCA#820 §5: "Complete Rocket Core and Rocket Communicator MVP first… Prove end-to-end orchestration through property-linked task capture… Subsequently assess secure general-purpose remote computer interaction". WP-CU was not authorized.
  - t1u §10, which listed remote computer interaction second and the four agents third to sixth.
  - MASTER §27–§29: Stage 2 read-only PM intelligence, then Stage 3 with maintenance request creation as the first write.

## 3. Priority workflow categories (t3u §2)

| Category            | Meaning                                                         | Evidence status (`strategy/WORKFLOW_KNOWLEDGE.md`)                                                                                                                                               |
| ------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rocket Documents    | Tenancy document package and Dropbox Sign e-signature           | **Verified run** (DOC chat). Not a callable agent                                                                                                                                                |
| Rocket Touchbase    | The existing **REALTOR showing-scheduling** workflow, not a CRM | **Operation of Touchbase itself: MISSING** (no transcript shows it). The Scheduler showing-texts flow for rental tenants is **adjacent only**. Owner confirmation needed `(owner decision OD-6)` |
| Rocket Ad Generator | Rental ad writing, photo edits, Craigslist draft and publish    | **Verified run.** The evidence is in the Research chat (RES); the Ad Generator chat holds none                                                                                                   |
| Rocket Research     | Rental comparables; Paragon sales CMA                           | Rental comps: 4 runs, **executor fetches, not browser runs; browser path UNVERIFIED** (RES). Paragon CMA: browser run, worked only through the owner's Mac (RA)                                  |

None of these is callable by Rocket Core. The demonstrated runs used Grok Bot's executor or browser, or the owner's Mac; none used a Rocket-owned engine (BROWSER_EXECUTION_ASSESSMENT §1).

- The earlier Grok conversations are workflow discovery, operational knowledge and feasibility evidence. They are not integration feasibility (t3u §2, §6).
- The knowledge extraction and reuse assessment are in `strategy/WORKFLOW_KNOWLEDGE.md`.
- **First useful workflow (milestone B):** chosen after the permitted-source assessment (OTD-06, EDD-15). Rental comps are not a dependency of milestone A; the historical comps runs were executor fetches, so no browser feasibility is claimed from them.
- **Re-aim (owner t167u, t168u):** the first functional sequence is SEQ-A, then WP-RC-A′ ∥ WP-CC-1′, then WP-AGENT-1 (MS-G1), then WP-PILOT-1 (MS-G2). MS-A stays the deterministic synthetic milestone. Hosting follows the director's Hobby ruling (DECISION_REGISTER §2c).
- Software verified to exist (read-only check, 2026-12-04): rocket-communicator, rocket-pm-dashboard, rocket-inspection-app and rocketlogic. A "Rocket Documents" coming-soon entry exists in `rocketlogic/lib/products.ts`. No functioning agent exists, which matches RCA#820.

### Initial professional software ecosystem (Director t170u and t171u, Dec 12, 2026, 12:17 PM PT; EDD-77)

Strategic direction. It authorizes nothing and does not change the current sequence: initial Android operational readiness stays the immediate priority.

| Platform       | Use                                                                       |
| -------------- | ------------------------------------------------------------------------- |
| MLS Paragon    | Authoritative professional listing and market research                    |
| Touchbase      | Real estate showing scheduling and coordination                           |
| Dropbox Sign   | Electronic signature preparation, delivery and tracking                   |
| Lone Wolf      | Real estate contract and form preparation                                 |
| Buildium       | Property management, rent data, tenancy records and financial information |
| Equifax Canada | Authorized credit checks and tenant screening                             |

- These platforms are prioritized as early operational-learning and authenticated-execution use cases after initial Step 6 validation.
- Software-first execution hierarchy: (1) approved APIs and existing integrations; (2) deterministic software and reusable procedures; (3) specialized hybrid AI workflows; (4) secure authenticated browser execution; (5) general computer interaction where necessary and authorized.
- Prefer API-based integration for Buildium and Dropbox Sign where existing subscriptions, permissions and commercial terms support it. Evaluate permitted authenticated browser access for Paragon, Touchbase and Lone Wolf.
- Equifax Canada: prefer an approved API integration under existing commercial arrangements; otherwise evaluate permitted secure authenticated browser execution. It supports future integration with rental application processing, Buildium, Rocket Documents and Dropbox Sign. It requires verified applicant consent, an authorized purpose, appropriate access controls, privacy protection, restricted data retention, and human oversight of screening decisions. Credit inquiries and their charges stay subject to applicable authorization controls. Raw credit reports are never retained in general AI memory or shared operational learning records.
- Workflows within and across these platforms are learned and optimized progressively from actual operational experience.
- Preserve user and organization isolation, applicable licensing restrictions, data privacy, credential security and human authority over consequential actions.
- No separate intelligence, memory or learning system per platform: reuse the existing Rocket Core architecture and capability infrastructure. No separate development work packages, additional audits or premature integrations.
- This direction authorizes no credential placement, authenticated access, credit inquiry, additional expenditure, external communications or consequential actions.

**Step 6 public browsing targets and source preferences (Director t172u, Dec 12, 2026, 12:27 PM PT; revised by Director t173u, 12:31 PM PT).**

- Final Step 6 public browsing targets: statcan.gc.ca, cmhc-schl.gc.ca, www2.gov.bc.ca, coquitlam.ca, theweathernetwork.com and wikipedia.org. If The Weather Network cannot be reached through permitted execution methods, use Environment Canada (weather.gc.ca) as the weather fallback. REALTOR.ca remains blocked.
- Source preferences, kept as reusable operational knowledge within the existing knowledge architecture and not hardcoded exclusive dependencies:
  - Craigslist and MLS Paragon are both essential for identifying currently available rental listings and matching properties against client requirements.
  - Craigslist is specifically for live rental listing discovery, not general rental market research.
  - MLS Paragon is preferred for residential sales, historical listing data, comparable properties and professional rental listing searches. Rocket Core progressively develops its own analytics and reporting from authorized Paragon data rather than depending on existing consolidated reports.
  - CMHC is for broader rental market statistics and housing research. It is not a replacement for Craigslist or Paragon.
  - Statistics Canada for demographic and population research.
  - Provincial government sites for regulatory research.
  - Municipal sites for local regulations and development information. Coquitlam is the initial municipal test target, expanding to other municipalities naturally through use.
  - Craigslist is retained as an important early operational integration objective. Compliant access methods, such as permitted alerts, email processing and user-assisted execution, are identified when development reaches the rental matching workflow. The existing automated-browsing restriction (prohibited-sources.ts, OTD-09) remains in force pending an acceptable access method.
- No additional development scope, no separate workstream, no delay to initial Android readiness, and no change to activation priorities.

### Initial supervised live Android conversational milestone (Director instruction, Dec 13, 2026, 12:42 PM PT; EDD-78)

The Director formally accepted the initial supervised live Android conversational milestone. This record authorizes nothing: no additional billable development, permission expansion, consequential execution or production change, and no broad audit or additional architectural work. Included development allowances continue wherever practical. Times are PT (UTC-7), Dec 13, 2026.

**Release context**

- Production `dpl_47pV4vQC1SjEMqcSuzw9LxYpC1hL` (commit `ddf40a3`, PR #70) was promoted at 4:14 AM with no rebuild. The rollback target is `dpl_Frky9jDXhzQ3i9PgeVJKfQowgvG5` (`6a64fd0`). Production auto-assign of custom domains is Disabled (Vercel dashboard, 5:12 AM), so the later merges to `main` did not change production.
- Targeted correction: PR #71 (worker) merged at 5:12 AM as `ad6597b`. It sends `max_completion_tokens` 4096 (environment limit 8192) with `reasoning_effort` low and a 60 s timeout, and records provider errors as sanitized `model-error:<status>:<code>`. PR #72 (Android Core screen polling, 0.9.5-rc2, versionCode 8) merged at 5:23 AM as `af6c0b8`. Both received an independent ACCEPT with no P0–P2 findings, and CI was green.
- The guest worker was redeployed from `ad6597b`; the previous build is kept as the `*.ddf40a3` rollback trees. The owner installed the signed rc2 APK (signing certificate 56:03:FC…).

**Demonstrated capabilities**

- The owner typed objectives on the Android Core screen and tapped Run objective. The request reached the server, the guest worker claimed it and made one read-only Step 6 planner call to model `gpt-6.2-sol`, and the answer was stored and returned to the app.
- Answers appeared automatically on the Core screen without opening History. The owner reported the app was "a little laggy".
- Follow-up questions in the same thread were answered in context.
- Scope stayed read-only and within the six permitted sites (Statistics Canada, CMHC, the Government of British Columbia, the City of Coquitlam, The Weather Network, Wikipedia). REALTOR.ca, Paragon and Craigslist browsing remain blocked. When asked for active rental listings, Rocket said correctly that none of its permitted sites lists them, rather than inventing an answer.
- An accidental duplicate submission was cancelled before it ran. Spend stayed within the US$2.40 validation ceiling, with the worst case reserved before each call.

**Execution results (supervised conversation, 11:27–11:37 AM)**

| Time     | Objective                                                               | Result                                                                         | Settled cost |
| -------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------ |
| 11:27 AM | "how many websites do you have ability to look at"                      | Answered correctly with the six permitted sites                                | $0.000944    |
| 11:33 AM | "how many websites do you have ability to look at" (asked again)        | Answered correctly with the same six sites                                     | $0.000944    |
| 11:35 AM | "what site would you view rental listings from for a market comparison" | Named CMHC for rent and vacancy benchmarks, noting CMHC has no active listings | $0.001282    |
| 11:36 AM | "what site would you pull active rental listings from"                  | Said correctly that no permitted site provides active rental listings          | $0.001154    |

All four completed with no error and no stop. No failures or repeated retries occurred in this round.

**Expenditure against the US$2.40 ceiling**

| Category                                                                                                    | Amount        |
| ----------------------------------------------------------------------------------------------------------- | ------------- |
| Confirmed actual (4 settled calls)                                                                          | $0.004324     |
| Uncertain (two 4:18 AM refusals caused by the rejected `max_tokens` parameter, counted at full reservation) | $0.023828     |
| **Total counted**                                                                                           | **$0.028152** |

Each call reserves the worst case (about $0.043) before sending; a reservation is released as the call settles and is not added on top.

**Remaining limitations**

- **P1, normal restart after a graceful stop needs manual database edits.** `execution_host_liveness.graceful_stop_at` persists for the worker id, is restored into memory at the next start, and is written back by the COALESCE heartbeat. On Dec 13, recovery needed owner SQL run outside the guest plus a controlled restart at 11:27 AM.
- A graceful stop writes an organization stop row in `execution_org_stop` that the worker role `rocket_runner` cannot delete.
- In-app Cancel for a Step 6 run returns 500. This is a packaging defect: the core routes' file tracing omits `@aicaa/rocket-core`, `@aicaa/s2-action` and `playwright-core`.
- Double taps can create duplicate requests (PR #72 review findings F1 and F2).
- A cancelled duplicate's `core_request` and `core_execution` stay "running" (P3 state consistency).
- One production Postgres 26000 "prepared statement does not exist" error on `GET /api/v1/core/state` at 11:17:33 AM. It was isolated and has not recurred; it is monitored without a configuration change.
- Polling lag: the Core screen checks for updates every few seconds, so answers appear with a delay.

The Director asked for one bounded reliability correction proposal covering these limitations. That proposal is separate from this record and authorizes no implementation.

**Approved planning context only (owner direction, Dec 13, 2026)**

- **Craigslist:** compile active rental listing links from Craigslist saved-search email alerts into an email. Automated browsing of Craigslist stays blocked. This needs development authorization and the separate Gmail send-permission gate.
- **MLS Paragon:** the owner uses Paragon's built-in CMA and email-listing tools (to clients, himself or others). Rocket does not browse Paragon.
- Neither item authorizes development, credentials, Gmail send permission, external communications or expenditure.

**Next product design priority.** The conversation-first Android interface redesign. The Director and owner will establish that design direction separately.

## 4. Property-linked capture (the accepted Stage 1 workflows, retained by t3u §14)

These run in the existing Android app (RCA#797 §1):

- W1, capture (example paraphrased, not quoted): a follow-up instruction about an owner and a property issue leads to a clarification or a proposal, then one task.
- W2, clarify.
- W3, reject.
- W4, resume without duplicates.
- W5, honest unavailability.

They are kept (EDD-26). Their place in the new sequence follows PSS-7 (DECISION_REGISTER §3).

**Stage 1 excludes** the items in the controlling list, Android ruling §11, which are "deferred, not rejected": voice, share-sheet, screenshots and screen capture, screen awareness, push notifications, commercial PWA, WhatsApp, long-term memory learning, autonomy levels 3–4, general PM dashboard questions, and extra business capabilities. Also excluded:

- a web coordinator (STAGE1 scope l.405);
- email or SMS sending, reminder delivery, maintenance execution, autonomous reminders, PM writes, and owner or tenant contact (RCA#782 §3);
- release to other users without separate authorization (Android ruling §1D).

The four t3u categories include consequential external actions (booking, publishing, messaging). These remain excluded until the exact scope is stated per slice (PSS-10) and the owner grants the category permission (OD-9). Site policies also limit them: Craigslist terms bar automated posting, and BC MLS rules bar scraping (OTD-09, OTD-17).

Live-data acceptance also needs partial-address resolution (D-A) and WP-PM-1.

## 5. Deferred (F)

- Commercial PWA.
- Autonomy levels 3–4 (ADR-008).
- Step B thresholds (U-2).
- Eight branding and distribution decisions (ADR-012).
- Rocket Dev beyond the read-only `dev.assignment.propose` capability (EDD-33; AM-12): coding-agent gateway, automated edits, branches, pushes, merges and deploys (`ROCKET-DEV.md`).
- Advanced dashboards, trend analysis and optimization analytics after the first release (t3u §15). That scope deferral is not an optimization waiting period. Recommendations follow the launch baseline evidence rule in §2.
