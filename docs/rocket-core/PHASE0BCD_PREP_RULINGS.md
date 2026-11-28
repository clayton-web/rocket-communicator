(Issued by Clayton's architecture director (ChatGPT), relayed by Clayton 2026-11-28 11:25 PT. Governing. Issued BEFORE the director saw the Phase 0B Vercel findings in PHASE0B_VERCEL_FINDINGS.md.)

ROCKET CORE ARCHITECTURE
Phase 0B/0C/0D Preparation Review and Implementation Rulings

Overall outcome: APPROVED WITH MINOR MODIFICATIONS — ISOLATED CI REPAIR IMPLEMENTATION AUTHORIZED

Acknowledged repository state: clayton-web/rocket-communicator PR #1, head 8a3ada0, base 7f6bf2f, docs only, not merged, no remote release branch, GitHub/Vercel settings unchanged, no production deployment.

The batch ADR text verification is accepted based on the supplied report. No further broad architectural review is required unless new material conflicts or consequential decisions emerge.

---
1. ADR-012 REMOVED PROVISIONS

Provision 1 — RULING: MODIFY AND RETAIN. Replace with:
"Rocket Core exposes a common, versioned application-facing contract for supported clients. This contract may initially be implemented through internal service interfaces and subsequently exposed through an authenticated HTTP API where required.
The native Android application is the intended richer personal interface. A commercial PWA is the intended commercial interface, with the existing communicator serving as the initial implementation candidate.
Rocket Inspection and Rocket PM remain independently functional specialized applications.
A new PWA or separate frontend repository is not required unless justified by product, security or deployment requirements."
Rationale: preserves the shared backend strategy; avoids unnecessary frontend redevelopment; maintains independence of specialized applications; does not force HTTP communication between modules in the same server process; allows future independent deployment. Master conflict: none after modification.

Provision 2 — RULING: MODIFY AND RETAIN. Replace with:
"Neither Rocket Inspection nor Rocket PM is designated as the primary commercial Rocket Core conversational interface.
Both remain specialized applications that may expose contextual entry points into Rocket Core through approved integration contracts.
The existing communicator is the initial commercial-shell candidate."
Rationale: specialized applications should not own central conversational intelligence, but this must not prohibit useful contextual integration (e.g., a future Inspection UI asking Rocket Core about an inspection discrepancy while retaining the inspection as active context). The distinction is between embedding an entry point into Rocket Core and embedding ownership of Rocket Core within a specialized application. Master conflict: none.

Provision 3 — RULING: KEEP WITH CLARIFICATION. Recommended wording:
"Do not introduce Rocket Core as a mandatory dependency within the existing offline inspection draft, autosave or report-generation workflows.
Rocket Inspection must retain its established offline and independently functional behaviour.
Similarly, the PM dashboard must remain an authoritative property management application rather than becoming the owner of Rocket Core's central orchestration.
Optional contextual integrations may be introduced through approved application capability contracts, provided they do not compromise existing workflows, offline operation or authoritative data ownership."
Rationale: prevents interpretation as a permanent prohibition on contextual AI inside these apps. Rocket Core should enhance existing applications without making their essential functions dependent on AI availability or network connectivity. Master sections 4, 5, 9, 33.

Provision 4 — RULING: MODIFY AND RETAIN. Replace with:
"Rocket Core's client-facing contracts may include a versioned client capability profile describing supported interaction methods and presentation capabilities.
Native screen capture, Android assistant integration and device-specific functionality must not be assumed by the Core backend.
The commercial PWA may submit screenshots, documents, shared content and other supported input through standard upload or sharing mechanisms.
Equivalent business outcomes should be supported where practical without requiring interface feature parity."
Security requirements: client profile information must not grant privileges; client-supplied profiles and capability claims are untrusted input; authentication and authorization remain server-enforced; client profile metadata must not expose unnecessary device or personal information; Core must handle absent, unsupported or older client profiles safely.
Timing: define the logical client capability contract now if necessary; do not build a comprehensive client capability negotiation system during Phase 0. "clientProfile" is an acceptable implementation option, not a mandatory finalized field name. Master sections 22–24, 31.

Provision 5 — RULING: MODIFY AND RETAIN. Replace with:
"Do not initiate a new commercial frontend or substantial UI redesign during Phase 0.
Stage 1 should preferentially reuse the existing communicator or another existing user-facing interface, with only the minimum changes necessary to demonstrate conversational property-linked task capture.
A minimal internal client may be used for early integration testing and technical demonstrations.
Stage 1 is not considered operationally complete until an authorized user can perform the approved workflow through a usable interface, receive an accurate execution confirmation and continue the relevant conversation.
A full commercial PWA redesign, advanced Android assistant integration and public customer onboarding remain deferred."
Rationale: initial implementation must demonstrate genuine business value; do not substitute an internal API demonstration for the actual Stage 1 user workflow. Master sections 22–26.

ADR-012 final ruling: retain all five provisions with the modifications above; none discarded. ADR-012 should preserve: existing communicator reuse; common Core client contracts; native Android and commercial PWA differentiation; specialized application independence; offline inspection reliability; optional contextual integrations; server-enforced permissions; minimal initial UI requirements; deferred commercial branding and distribution decisions. ADR-012 is architecturally resolved after these changes are recorded.

---
2. CI REPAIR PROPOSAL — RULING: APPROVE FOR ISOLATED IMPLEMENTATION

Authorize Cursor to implement the proposed CI repair on an isolated feature branch or worktree based on the verified main baseline. Limited to: reminder test corrections; independent timezone conformance fixtures; timezone runtime compatibility checks related to CI; Android CI SDK setup correction; restoration of all existing required CI jobs; directly related documentation. Does not permit merging, changing production settings, modifying production data or deploying to production.

2.1 Reminder test correction. Approve correcting the seven obsolete November 2026 expectations. For America/Vancouver, November 2026: UTC offset remains −07:00; no autumn rollback; no repeated local hour from a November DST transition; local 09:00 = 16:00 UTC. These fixed values are appropriate in dated conformance fixtures; they must not become fixed offsets in application implementation. Use IANA identifiers for runtime scheduling.
Required coverage (preserve or introduce): Vancouver historical winter offsets before the 2026 change; Vancouver's March 2026 transition; Vancouver's November 2026 behaviour; future Vancouver recurrence under verified rules; local calendar-date arithmetic; one-time reminder scheduling; recurring reminder scheduling; relative-date interpretation where already covered; existing behaviour in timezones that still observe seasonal clock changes. Do not remove all DST transition coverage; at least one appropriate seasonal timezone should continue to exercise repeated-hour and skipped-hour handling. Test cases proportionate to the existing scheduler's functionality.

2.2 Independent conformance fixtures. Approve IANA tzdb-2026e as the technical reference, subject to verifying the referenced source. Expected values must not be calculated exclusively with the runtime implementation under test. Document: source release identifier; source file; relevant rule; fixture date; expected local time; expected UTC timestamp or offset; reason. Keep ordinary behaviour tests separate from tz-data conformance tests where practical. A future rule change should require deliberate review of affected fixtures, not silent acceptance via dynamically regenerated expectations.

2.3 Runtime timezone guard. Preserve the approved guard. It should: identify runtime tz-data/ICU version where exposed; verify representative Vancouver offset behaviour; produce actionable diagnostics on incompatibility; avoid requiring identical version strings across platforms; avoid unnecessary production dependencies. The CI implementation may establish CI-level checks. Production runtime compatibility remains a separate verification before reminder delivery. Do not introduce a new production startup failure or runtime shutdown mechanism under this CI-only authorization.

2.4 Presentation labels. BC has introduced Pacific Time, abbreviated PCT, as its year-round terminology. PST/PDT must not be treated as permanent Vancouver display labels; America/Vancouver remains the scheduling identifier; runtime abbreviations are presentation information, not scheduling inputs; do not assume every ICU/OS exposes PCT; do not require an exact localized abbreviation in a test unless it is an explicit application presentation requirement. If a test verifies timestamp conversion, assert the timestamp or offset instead of an obsolete abbreviation. If a presentation test reveals the application displays an outdated hard-coded PST/PDT label, report that as a separate application presentation issue; do not silently modify production presentation code under the CI authorization. A future display implementation may use Pacific Time or PCT.

2.5 Android CI repair. Approve adding "packages: platform-tools" to the existing android-actions/setup-android@v3 configuration, provided inspection confirms the input is supported and required SDK components remain installed. Verify: action accepts the input; removed "tools" package no longer requested; required SDK platforms, build-tools and platform-tools remain available; Gradle configuration compatible; Android build and test coverage intact. Do not disable Android tests, remove the Android job or add unconditional success handling. Avoid unrelated dependency upgrades. If the one-line correction is insufficient, report the failure and prepare the smallest justified additional change.

2.6 Application code scope. No change to occurrence.ts is authorized. If testing reveals an actual implementation defect: document the failing behaviour; provide a reproducible test; explain expected behaviour; identify affected code; request separate approval. Do not expand the CI repair into an application behaviour change.

2.7 CI repair acceptance criteria:
1. All seven previously failing reminder tests corrected appropriately.
2. Independent timezone conformance fixtures pass.
3. Runtime compatibility diagnostics available as approved.
4. Android setup succeeds without requesting the removed SDK package.
5. Existing Android build and test coverage intact.
6. The web job executes rather than being skipped.
7. Contracts, domain, web and Android jobs all genuinely pass.
8. No required tests disabled or weakened.
9. No unrelated application code changes.
10. Reminder and notification delivery remain disabled.
11. Changed-file list reviewed against approved scope.
12. Exact tested commit recorded.
13. No production deployment or production data modification.
Before pushing the isolated branch, verify that the relevant workflows and Vercel configuration will not promote the branch to public production. Ordinary isolated CI and safe preview activity are permitted only where existing environment configuration cannot cause unauthorized production writes or other external side effects. If safe remote CI cannot be established, perform local testing and report the blocker.

---
3. AUTHORITATIVE BC TIMEZONE EVIDENCE — DIRECT GOVERNMENT EVIDENCE REQUIRED AND NOW INDEPENDENTLY VERIFIED
IANA is the technical authority; provincial policy verified via original government publication. Reference both in ADR-018.
Source 1 — "Adopting permanent daylight saving time", March 2, 2026, release 2026AG0013-000209. https://news.gov.bc.ca/releases/2026AG0013-000209 ; archive https://archive.news.gov.bc.ca/releases/news_releases_2024-2028/2026AG0013-000209.htm . Policy: March 8, 2026 was the final seasonal clock change for affected Pacific-time communities; the November 1, 2026 rollback was eliminated; Pacific time remains UTC−7 year-round; existing mountain-time arrangements in certain BC communities unaffected.
Source 2 — "No falling back with B.C.'s new time zone code, Pacific Time: PCT", September 17, 2026, release 2026CITZ0009-001073. https://news.gov.bc.ca/releases/2026CITZ0009-001073 . Pacific Time is the year-round designation; PCT is the official abbreviation; PST/PDT described the previous seasonal arrangement.
Source 3 — verified IANA tzdb-2026e northamerica file; record the exact source reference used by Cursor.
Distinguish: provincial policy; IANA technical implementation; installed runtime behaviour; application scheduling behaviour; user-facing presentation. Runtime output alone is not proof of policy; the announcement alone is not proof every runtime is updated. Government publications plus verified IANA fixtures are sufficient for this scoped correction. ADR-018: timezone policy question resolved for CI repair; production runtime compatibility and notification delivery readiness remain open.

---
4. PHASE 0C CONTAINMENT PROCEDURE — APPROVE TEMPLATE DIRECTION WITH ADDITIONAL SAFEGUARDS
Reported Vercel trigger behaviour is documentation evidence, not proof of the current project's settings. Do not apply containment until Clayton completes verification and approves the exact procedure.
4.1 Preflight before creating release: verify public production hostname; deployment assigned to it; full commit SHA; associated repo and production branch; deployment available for recovery; whether additional production domains exist; whether production cron jobs or other scheduled functions are configured; preview vs production environment separation; that previews cannot initiate unintended production side effects. Trace the public alias to its deployment rather than inferring from names or GitHub status labels.
4.2 Branch creation safeguards: create release from the exact verified public-production commit, not current main. Before creation: confirm release does not exist; the commit exists in the connected repo; creation will not trigger unauthorized production promotion; record the starting SHA. Do not rely on deployment deduplication as a safety control. If creation unexpectedly triggers an unsafe deployment or side effect, stop and follow recovery.
4.3 Apply initial protection before switching production branches. Preferred sequence (subject to platform support): 1 record starting configuration and deployment evidence; 2 establish applicable branch restrictions; 3 create release from verified live commit; 4 verify release SHA; 5 verify release protection active; 6 verify main protection or interim push restrictions; 7 change Vercel production branch to release; 8 verify public hostname still serves the original approved deployment; 9 verify production environment unchanged; 10 record resulting settings and branch state. If GitHub rules must be created after the branch exists, document the dependency and minimize the interval. No unauthorized branch update during the procedure.
4.4 Release protection requirements (ultimately): restricted update authority; review of release changes; verified release-candidate CI; no unauthorized direct pushes; no unauthorized force pushes; protection against deletion; restricted admin bypass; separate production release authorization. Protecting main does not protect release. Final required checks configured in 0E.
4.5 Vercel stop conditions: unexpected redeployment prompt; selected branch not at confirmed live SHA; public domain associated with another deployment; production env vars unexpectedly change; undocumented automation appears; scheduled functions may be affected; required branch protection cannot be established; recovery path cannot be verified; any other unapproved production change. Do not accept an unexpected deployment prompt to complete configuration.
4.6 Retain configuration vs application recovery distinction. Application recovery restores the previously verified deployment or an approved known-good release. Do not automatically restore main as production branch. Do not promote an arbitrary preview as rollback. Evaluate any recovery requiring rebuild, promotion, env change or migration for actual effects.
4.7 Post-containment evidence: release at intended starting commit; main at expected baseline; interim restrictions active; Vercel shows release as production branch; public hostname still serves intended deployment; no unauthorized deployment; no unexpected production env change; no reminder/notification setting changes. Non-destructive smoke check of the public app. No production write as smoke test. Do not test containment by pushing an arbitrary commit to main.
4.8 GitHub permissions: GitHub Free eligibility accepted as supporting evidence. Agent token 403 on classic protection is an access limitation; do not escalate agent permissions solely for this. Clayton may verify branch protection/rulesets directly in the GitHub UI; record evidence without exposing credentials.

---
5. PARALLEL WORK AUTHORIZATION
Vercel verification need not block isolated CI repair development.
Rocket Core Architecture: record these rulings; restore ADR-012 provisions as modified; update ADR-018 with government sources; update containment template; maintain outstanding production verification checklist; coordinate isolated CI repair scope.
Cursor authorized: documentation updates to PR #1; read-only repository inspection; isolated CI repair implementation; local testing; safe feature-branch CI subject to verified deployment and side-effect restrictions; preparation of a separate CI repair PR; reporting results and evidence.
Cursor NOT authorized: merging PR #1; merging the CI repair PR; creating the release branch; modifying GitHub production branch settings; modifying Vercel settings; deploying production; modifying production application behaviour beyond approved scope; modifying production data; enabling reminder or notification delivery; implementing packages/rocket-core; beginning Stage 1.
Clayton: complete outstanding Vercel verification (communicator and PM: production domain and deployment, deployed commit, repository binding, production branch). Then Rocket Core Architecture completes the containment procedure with exact values; the procedure must be reviewed and explicitly authorized before execution.

---
6. REQUIRED CI IMPLEMENTATION COMPLETION REPORT
1 starting repo and commit SHA; 2 isolated branch/worktree id; 3 final implementation commit SHA; 4 changed files; 5 summary of each reminder test correction; 6 independent fixture sources and expected results; 7 runtime tz-data and compatibility observations; 8 Android setup correction; 9 local test results; 10 remote CI results for all four jobs; 11 confirmation no tests skipped/disabled; 12 confirmation occurrence.ts and other production logic unchanged; 13 confirmation reminder delivery remains disabled; 14 production deployment impact; 15 remaining blockers; 16 recommended merge prerequisites.
Report unexpected failures rather than repeatedly expanding scope. Once CI repair is reviewed and containment verified, prepare the Phase 0F controlled integration sequence. No additional architectural review required for a conforming repair.

---
7. UPDATED DECISION MATRIX
| Decision | Ruling |
|---|---|
| ADR-012 provision 1 | MODIFY AND RETAIN |
| ADR-012 provision 2 | MODIFY AND RETAIN |
| ADR-012 provision 3 | KEEP WITH CLARIFICATION |
| ADR-012 provision 4 | MODIFY AND RETAIN |
| ADR-012 provision 5 | MODIFY AND RETAIN |
| ADR-012 architectural direction | RESOLVED AFTER DOCUMENTATION UPDATE |
| Isolated CI repair implementation | APPROVE |
| Direct BC government policy evidence | REQUIRED AND VERIFIED |
| IANA conformance fixture strategy | APPROVE |
| PCT presentation terminology | DOCUMENT; APPLICATION CHANGE NOT AUTHORIZED |
| Android CI correction | APPROVE, SUBJECT TO VERIFICATION |
| Changes to occurrence.ts | NOT AUTHORIZED |
| Phase 0C procedure template | APPROVE WITH ADDITIONS |
| Apply containment | NOT YET AUTHORIZED |
| Merge CI repair | NOT YET AUTHORIZED |
| Merge PR #1 | NOT AUTHORIZED |
| Production deployment | NOT AUTHORIZED |
| Pure Core module implementation | NOT YET AUTHORIZED |
| Reminder delivery | NOT AUTHORIZED |
| Stage 1 implementation | NOT AUTHORIZED |

8. UPDATED PHASE STATUS
0A Accepted; 0B Prepared, Clayton verification outstanding; 0C Direction approved, execution pending; 0D Isolated implementation approved; 0E–0I Pending. Phase 0D implementation may proceed before 0C execution. Phase 0D merging may not proceed before verified containment.

9. FINAL OUTCOME: APPROVED WITH MINOR MODIFICATIONS. Proceed with: 1 final targeted documentation corrections; 2 isolated CI repair implementation; 3 Clayton's Vercel verification; 4 completion of the exact containment procedure; 5 separate authorization for containment execution; 6 controlled integration following verified containment and passing CI. Do not reopen resolved decisions without material new evidence. Do not expand Phase 0 into future product capabilities.

Review limitation: based on the supplied report; the actual PR diff, implementation files, GitHub settings, Vercel configuration and installed IANA sources were not independently inspected by the director. The BC government publications were independently verified.
