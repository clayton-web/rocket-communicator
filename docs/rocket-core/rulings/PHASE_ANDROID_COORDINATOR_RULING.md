# ROCKET CORE — ARCHITECTURE DIRECTOR RULING: Proposed Android Phone Coordinator Interface
Relayed by Clayton Beckler on 2026-12-01. Decision: APPROVED WITH CONDITIONS. Authorization: planning only. No implementation, merge or deployment authorized. (Lists below are transcribed faithfully; wording is lightly condensed in places.)

## 1. Decisions A–F
A. Sequencing: APPROVED WITH CONDITIONS as the plan of record. Production containment remains the first operational priority. Documentation and planning may proceed concurrently where they introduce no operational side effects.
B. Android text chat as first client: APPROVED. The existing native Communicator Android app is the first personal conversational interface to Rocket Core. Android is a presentation and interaction layer. Rocket Core handles interpretation and orchestration. Existing domain services retain ownership of business records and execution. No new standalone app or web shell. Commercial PWA remains deferred.
C. Parallel Stage 1 scope documentation: APPROVED, subject to Clayton's explicit authorization (GIVEN 2026-12-01 for the docs-only draft). Document must be marked "Draft — Pending Phase 0G Validation." It may define intended behaviour, interface contracts, security requirements, acceptance criteria and exclusions. It must NOT introduce implementation code, migrations, dependencies or new architectural commitments. Any assumptions about Phase 0G must be identified and reconciled before Stage 1 implementation approval.
D. Personal side-loaded Android build: CONDITIONALLY APPROVED. Installing the app and deploying/enabling the backend capability are separate operations. Each needs separately recorded authorization: building the Android test package; installing it on Clayton's phone; deploying a Core-enabled backend; enabling Core for Clayton; permitting writes to live business data; releasing to other users. Client-side feature flags are insufficient: access must also be enforced by the backend using authenticated identity and server-side permissions.
E. Minimal internal web client: DEFERRED. No separate internal web coordinator. CLI test harnesses, automated integration tests and direct authenticated API testing are acceptable. A temporary web client may be reconsidered only if a documented Android blocker materially delays Stage 1.
F. Additional gates and conditions: REQUIRED (sections 2–11 below). Incorporate into the plan of record and the Stage 1 scope document.

## 2. Revised execution sequence
1. Complete Communicator production containment and submit evidence for acceptance.
2. Complete PM containment as an independently authorized operation.
3. Merge PR #2 following explicit authorization and successful CI.
4. Rebase PR #1, verify all four required CI checks, merge following separate authorization.
5. Submit the Phase 0G scoped implementation proposal for architectural review.
6. Implement and validate Phase 0G following explicit authorization.
7. Reconcile and finalize the Stage 1 scope document against the accepted Phase 0G implementation.
8. Obtain architectural approval and Clayton's implementation authorization.
9. Implement Stage 1 on an isolated branch and submit a PR with supporting evidence.
10. Establish an authorized private backend test environment.
11. Complete synthetic-data testing.
12. Install the personal Android build and enable the capability for Clayton only, following authorization.
13. Conduct personal acceptance testing.
14. Submit Stage 1 results for architectural review.
Stage 1 scope documentation may proceed in parallel with steps 1–6. Production release remains a separate future decision.

## 3. Production containment requirements
Before accepting containment, provide evidence of: exact production commit and deployment identifiers; correct public domain and deployment alias assignments; automatic deployment containment; continued operation of existing production functionality; identified last known-good deployment and rollback procedure; reminder delivery and Gmail Review remaining disabled. Merging a PR must not implicitly authorize a production deployment.

## 4. Phase 0G architectural requirements
Phase 0G remains a pure, in-process Rocket Core module within the Communicator monorepo, consistent with ADR-001. Acceptance requires: independent execution and testing without Android, PM, databases or external AI providers; automated enforcement of the approved four-layer package boundaries and forbidden imports; no direct network, database, business-write or delivery side effects; typed inputs and outputs; deterministic policy and approval decisions; ability to operate using supplied or mocked interpretation results. External context retrieval, AI provider calls, persistence and execution belong outside the pure Core boundary, through the approved surrounding layers. No standalone Core microservice, separate database or additional infrastructure merely to satisfy Stage 1.

## 5. Stage 1 functional scope
Stage 1 remains limited to context-aware task and reminder capture against a property. Workflow:
1. Clayton submits a natural-language text instruction.
2. Rocket Core interprets the intended action.
3. Existing software retrieves authorized property context.
4. The system resolves the property, optional owner and follow-up date.
5. Rocket Core requests clarification where necessary.
6. The system prepares a structured action proposal.
7. Clayton explicitly approves or rejects the proposal.
8. Existing domain services execute the approved action.
9. The system verifies the actual execution result.
10. Android displays the verified result.
Reminder capture does not authorize reminder delivery. Android must reuse the existing capture-to-proposal workflow where architecturally appropriate.

## 6. Temporary conversation state
Include: current conversation context; pending action proposals; approval and execution records; recovery of pending actions after interruptions. Exclude: long-term conversational memory; automatic preference learning; cross-conversation personalization; new memory-learning infrastructure. Reuse existing persistence where suitable. Cursor must VERIFY suitability rather than assume.

## 7. Approval integrity
The existing confirmation endpoint may be reused only if it satisfies the required safeguards. Approval must be bound to: the authenticated user; the exact proposed action; the resolved property; the intended changes; the proposal version. The system must prevent duplicate execution, unauthorized confirmation, expired proposal execution and silent modification of approved proposals. Material changes between proposal and confirmation must trigger revalidation and renewed approval where necessary. AI must not determine whether mandatory approval can be bypassed.

## 8. Backend security and feature controls
Stage 1 must include server-enforced feature controls and a kill switch. Required defaults: Core capability disabled; Android coordinator interface disabled; no authorized pilot users; new capability's production business writes disabled; reminder delivery disabled; Gmail Review disabled; autonomous execution disabled. clientProfile may describe client capabilities but must never serve as proof of identity or authorization. Organization, role and property-level permissions remain mandatory. Disabling Rocket Core must not disable existing Communicator functionality. A private backend test environment must be available and authorized before personal Android testing begins. Synthetic-data testing must precede live-data testing.

## 9. Software-first and AI-minimal
The scope document must explicitly identify which operations require AI and which use conventional software. Use conventional software wherever possible for: exact property lookup; property alias matching; standard date calculations; permission validation; approval enforcement; task creation; execution verification; audit records. AI may assist with informal language interpretation, ambiguity resolution and reasoning where deterministic software is insufficient. A simple approval button press must not require another AI call. Record AI call counts, latency, errors and estimated costs during testing. Define measurable performance and cost targets in the scope document based on an established baseline.

## 10. Mandatory Stage 1 acceptance tests
Core functionality: capture a task using an exact property address; resolve a property from a partial address; request clarification when multiple properties match; resolve relative dates using Vancouver time; create an approved task and verify the saved record.
Security and approval: cancel a proposal without creating a task; reject unauthorized property access; reject duplicate confirmation requests; reject expired or materially changed proposals; prevent access when the server-side feature flag is disabled.
Android reliability: recover from network interruptions; handle app closure during a pending approval; prevent duplicate tasks after repeated button presses; display genuine backend failures accurately; preserve existing Communicator functionality.
Operational safeguards: verify reminder delivery remains disabled; verify Gmail Review remains disabled; verify AI usage and execution audit records; demonstrate the server-side kill switch; complete synthetic-data testing before live-data testing.
A successful demonstration of one conversation is insufficient for Stage 1 acceptance.

## 11. Explicit scope exclusions
Voice; share-sheet integration; screenshots and screen capture; Android screen awareness; push notifications; commercial PWA; WhatsApp; long-term memory learning; autonomy levels 3 and 4; automated reminder delivery; maintenance request creation; tenant communications; email drafting and sending; general-purpose PM dashboard questions; additional business capabilities. Future consideration via separately approved scopes is not prohibited.

## 12. Review limitations and unresolved dependencies
Relies on Phase 0 findings supplied by Grok. The director has not independently inspected the repository, master document, ADR-012, CI results or Vercel configuration. Cursor must verify whether the existing confirmation endpoint and persistence mechanisms satisfy the additional requirements without modification. The backend readiness gate, kill switch, temporary conversation state, synthetic-data testing, approval integrity safeguards and AI performance measurements are NEW conditions, not claims about existing functionality. Any conflict between these conditions and an existing approved ADR must be reported to the Architecture Director before proceeding.

## 13. Instructions to Grok
Incorporate this ruling into the plan of record. Prepare instructions for Cursor to draft the Stage 1 scope document, subject to Clayton's explicit authorization. The scope document must include: references to applicable master document sections and ADRs; proposed component boundaries and responsibilities; existing functionality that can be reused; proposed API contracts; conversation state and approval handling; security and feature flag controls; backend testing and deployment strategy; software-first execution and AI usage strategy; acceptance tests; identified dependencies, blockers and unresolved architectural questions; explicit exclusions and authorization boundaries. Return the completed scope document to the Architecture Director for review. Do NOT instruct Cursor to implement Stage 1 as part of this documentation activity.

## 14. Final authorization boundary
Approves the architectural direction and sequencing with stated conditions. Does NOT authorize production containment operations, PR merges, Phase 0G implementation, Stage 1 implementation, backend deployment, feature activation or production data modifications. Clayton retains final authorization at each gate. No previously settled architectural decision is reopened. Objective: the narrowest reliable version of Rocket Core on Clayton's phone, while establishing a reusable foundation.
