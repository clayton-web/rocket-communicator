# Decision Register

> **DRAFT (WP-GOV-2 Phase D; pinned to `d2c7f6d`).** Tier 5 index and reconciliation layer. It holds no decision text of its own, and the operative wording stays in the cited source. `docs/DECISIONS.md` and the decision harness (D165) are frozen for this work, referenced and never edited (t1u §2).
> `RCA#n` resolves through `RCA_CITATION_MAP.md`. Open items are in `OPEN_QUESTIONS.md`. Classes A–F are defined in GOVERNANCE §2. This register shows **ruling status only**. Execution state is in PROJECT_STATE.

## 1. ID qualifier scheme `[Q-8]`

Source records keep their IDs. New documents use the qualified form. No new `D` + three-digit token is created, and qualified IDs use one or two digits.

| Qualified ID                      | Original      | Meaning                                                                                          | Source                                      |
| --------------------------------- | ------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| P0-D1…D9                          | D1–D9         | Phase 0 ADR rulings (P0-D4 modifies ADR-014)                                                     | RCA#39                                      |
| P0A-Dec5                          | "Decision 5"  | Phase 0A ruling cited by ADR-007                                                                 | RCA#51                                      |
| P0G-D1…D4, P0G-C1…C6, P0G-G1…G7   |               | Phase 0G package (closed)                                                                        | RCA#424–RCA#637                             |
| PR7ADM-D1, D2                     | D1, D2        | CRLF normalization; ruleset rate-limit gap (closed)                                              | RCA#737                                     |
| OPA-D1…D3                         | D1–D3         | Operation A deviations. OPA-D1 "does not establish a precedent for implicit execution clearance" | RCA#759                                     |
| DEV-D1…D11                        | D1–D11        | PR #7 merge and WP-GEN-1 deviations. DEV-D4 is the bypass-list gap                               | RCA#782, RCA#828, RCA#848, RCA#865, RCA#905 |
| GOV-M1…M11, GOV-A1…A6, H1…H7      | M, A, H       | Governance controls, amendments and deferred hardening                                           | RCA#643, RCA#659, RCA#663                   |
| PR2-M1, M2                        | M1, M2        | PR #2 merge conditions (closed)                                                                  | RCA#314                                     |
| CC-A0…A4; PMC-A1, A2              | A0–A4; A1, A2 | Communicator and PM containment                                                                  | RCA#247, RCA#296, RCA#309                   |
| REC-E1…E5                         | E1–E5         | Emergency recovery                                                                               | RCA#707                                     |
| RISK1-R1…R8                       | R1–R8         | Residual risks, series 1                                                                         | RCA#517                                     |
| RISK2-R5…R8                       | R5–R8         | Residual risks, series 2                                                                         | RCA#659, RCA#663, RCA#707, RCA#793          |
| GOVPKG-G1…G6; GEN1-G1…G6, GR1…GR3 | G             | Governance package (closed); WP-GEN-1 conditions (closed)                                        | RCA#670; RCA#627, RCA#793                   |
| DLB-R1…R7, DLB-E1…E15, DLB-C1…C8  | R-n, E, C     | Deliverable B risks, evidence and conflicts (coordinator text)                                   | RCA#792                                     |
| S1G1…S1G8                         | DLB G1–G8     | Stage 1 operational gates (coordinator text, accepted by structure in RCA#797; Q-9)              | RCA#792                                     |
| PS-1…5, PSS-1…17                  | —             | Proposed governance and sequencing supersessions (not in force)                                  | WP-GOV-2                                    |

The director-issued letter series (D-A…D-E, S1-A…S1-F, IDEM, U-1…U-5, R-A…R-D, K1…K9, W1…W5) keep their form. In handover text, always qualify bare "R5", "E2", "C5", "G1" and "D1".

## 2. Communicator decisions (`docs/DECISIONS.md`, read-only)

- The live register runs D001–D182. The frozen harness baseline is D001–D165. D158 is the authority model, and D165 is the register charter and harness.
- Rocket Core rulings touch these communicator decisions:
  - **D168** (responsibility persistence): preserved by D-C.
  - **D157** (one canonical Task domain, one shared proposal path, one interpretation capability; a second pipeline "requires its own approved architecture decision"). D-C conflicts with it (Q-22), and so do t3u's task history and interpretation (Q-29). No communicator decision approving a Core proposal pipeline was found.
- This register adds no communicator decisions.

## 3. Rocket Core rulings and owner directives

| Ruling                                                              | Date (PT) | Record                                                                                                     | Ruling status                                                                                                            | Class      |
| ------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------- |
| Master Architecture (RCA#18)                                        | 11-28     | `MASTER_ARCHITECTURE.md` (adds one attribution line and a Markdown table; Q-0a)                            | Governing (precedence: Q-24)                                                                                             | A          |
| Phase 0 rulings (RCA#39); Phase 0A (RCA#51)                         | 11-28     | `PHASE0_RULINGS.md`, `PHASE0A_REVIEW_RULINGS.md` (reflowed)                                                | ADR rulings stand; the rest is historical                                                                                | A / E      |
| Phase 0B/0C/0D (RCA#86, RCA#97)                                     | 11-28     | `PHASE0BCD_*` (condensed but labelled verbatim; Q-11)                                                      | Closed; containment principles retained                                                                                  | E / C      |
| Stage 1 scope (RCA#115)                                             | 12-01     | `PHASE_STAGE1_SCOPE_RULING_VERBATIM.md`. The condensed `PHASE_STAGE1_SCOPE_RULING.md` is non-authoritative | Partly superseded by RCA#127 §2                                                                                          | A / E      |
| Revised Stage 1 scope (RCA#127)                                     | 12-01     | `PHASE_STAGE1_REVISED_SCOPE_RULING.md`                                                                     | Active, as amended                                                                                                       | A / D      |
| Quality directive (RCA#133)                                         | 12-01     | `DIRECTIVE_ARCHITECTURAL_QUALITY_AND_DOCUMENTATION.md`                                                     | "Proposed" (Q-13)                                                                                                        | B?         |
| Phase 0G proposal (RCA#144)                                         | 12-01     | `PHASE0G_PROPOSAL_RULING_VERBATIM.md`                                                                      | Stage 1 amendments active                                                                                                | E / A      |
| Containment revision (RCA#162), review (RCA#169)                    | 12-01     | `CONTAINMENT_*_VERBATIM.md`                                                                                | Active (DELEGATE)                                                                                                        | B / C      |
| Android coordinator ruling                                          | 12-01     | `PHASE_ANDROID_COORDINATOR_RULING.md` (condensed; no original; Q-12)                                       | Active                                                                                                                   | A / D      |
| Containment: communicator (RCA#247, RCA#277), PM (RCA#296, RCA#309) | 12-01     | Transcript                                                                                                 | Controls retained                                                                                                        | C          |
| Documentation baseline, RISK1 (RCA#517)                             | 12-01     | Transcript                                                                                                 | Risks per GOVERNANCE §3                                                                                                  | B / E      |
| FRESH-15 origin (RCA#637)                                           | 12-03     | Transcript                                                                                                 | Active                                                                                                                   | B?         |
| Governance (RCA#643, RCA#659, RCA#663, RCA#670)                     | 12-03     | Transcript                                                                                                 | Active                                                                                                                   | B          |
| Recovery and R7 (RCA#707)                                           | 12-03     | Transcript                                                                                                 | Active                                                                                                                   | B          |
| PR #7 Operation A and Operation B (RCA#737, RCA#759)                | 12-03     | Transcript                                                                                                 | Closed. Non-precedent clause standing                                                                                    | E / B      |
| Phase 0G closure (RCA#782)                                          | 12-04     | Transcript                                                                                                 | Closed; standing-controls list active                                                                                    | E / B      |
| Deliverable B (RCA#792, coordinator text)                           | 12-04     | Transcript (assistant message)                                                                             | Accepted by structure in RCA#797; S1G provenance Q-9                                                                     | D          |
| WP-GEN-1 design (RCA#793), acceptance (RCA#905)                     | 12-04     | Transcript                                                                                                 | Closed with WP-GEN-1. The RCA#905 §6 hold on WP-S1-0 stays                                                               | E / D      |
| Stage 1 plan, t136u (RCA#797)                                       | 12-04     | Transcript. To become `rulings/STAGE1_PLAN_ACCEPTANCE_RULING_VERBATIM.md` (WP-S1-0)                        | Active; sequencing items under PSS                                                                                       | A / D      |
| Roadmap addendum, t137u (RCA#813)                                   | 12-04     | Transcript. To become `rulings/STAGE1_ROADMAP_ADDENDUM_RULING_VERBATIM.md` (K8)                            | Active. R-A sequencing superseded by RCA#820 §3. Roadmap items under PSS-1–4                                             | A / F      |
| Final reconciliation (RCA#820)                                      | 12-04     | Transcript                                                                                                 | Active. §3 and §5 under PSS-3 and PSS-7                                                                                  | D / B      |
| DEV-D9 (RCA#828), DEV-D10 (RCA#848), DEV-D11 (RCA#865)              | 12-04     | Transcript                                                                                                 | Closed                                                                                                                   | E          |
| WP-GOV-2 acceptance (t1u)                                           | 12-04     | `director/t1u_director_acceptance_verbatim.md`                                                             | Active                                                                                                                   | D          |
| **Owner strategic amendment (t3u)**                                 | 12-04     | `director/t3u_owner_strategic_amendment_verbatim.md`                                                       | Active owner strategy (Tier 1). It authorizes no execution. Sequencing supersessions need director acceptance (PSS-1–17) | Tier 1 / F |

- The t136u = RCA#797 and t137u = RCA#813 mapping is **inferred** (RCA#813 l.169; RCA#820 §1). WP-S1-0 confirms it before transcription.
- Other closed execution rulings (RCA#151–RCA#759) are E and are indexed in `RCA_CITATION_MAP.md`.

## 4. ADRs (`docs/rocket-core/decisions/`; A unless noted)

| ADR | Pointer                                                          | Ruling                                          | Later decisions                                                                                                 |
| --- | ---------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 001 | Module-first Core                                                | P0-D1 with conditions                           | PSS-6 (browser service)                                                                                         |
| 002 | Communicator Task is the system of record                        | In principle*                                   | RCA#127 §2.3 versioned confirm route and legacy-route rejection. Q-22, Q-29, PSS-14 (OTD-07)                    |
| 003 | PM owns property, tenancy, maintenance                           | In principle*                                   | D-A. t3u: business systems stay authoritative                                                                   |
| 004 | Code-defined registry                                            | In principle*                                   | —                                                                                                               |
| 005 | Entity references, not copied rows                               | In principle*                                   | K3 label snapshot                                                                                               |
| 006 | Context-free first pass. MVP strategy, not a permanent ban       | P0-D3 modify                                    | U-5, K5 (Stage 1, D). U-5 loop caps proposed (PSS-9)                                                            |
| 007 | Hybrid memory                                                    | P0A-Dec5. The matrix says "in principle" (Q-13) | t3u §12 categories (compatible)                                                                                 |
| 008 | Autonomy 0–2 through Stage 3                                     | In principle*                                   | t3u step 6 (later)                                                                                              |
| 009 | Record follow-ups, no delivery                                   | P0-D8                                           | D-B (Stage 1)                                                                                                   |
| 010 | Maintenance command                                              | In principle*                                   | —                                                                                                               |
| 011 | Rename the PM stub                                               | In principle*                                   | 0H status unknown (Q-13)                                                                                        |
| 012 | Shared API without parity                                        | Resolved                                        | t3u keeps the PWA distinction                                                                                   |
| 013 | `organizationId`                                                 | In principle*                                   | —                                                                                                               |
| 014 | Verify every property write. **The software check is permanent** | P0-D4 modify                                    | D-A (Stage 1 confirmation)                                                                                      |
| 015 | Contain deployment before merge                                  | P0-D2, P0-D9                                    | Lift condition: Q-6                                                                                             |
| 016 | PM credential identity                                           | In principle*                                   | S1G6                                                                                                            |
| 017 | Verify production PM before live read                            | P0-D6                                           | WP-PM-1                                                                                                         |
| 018 | IANA timezone                                                    | P0-D5 modify                                    | D-B                                                                                                             |
| 019 | Service credential is not user authority                         | P0-D7 with conditions                           | —                                                                                                               |
| 020 | Core schema                                                      | Direction approved                              | U-3. t3u task history (Q-29)                                                                                    |
| 021 | AI cost and observability contract                               | Documented; "Implementation not authorized"     | t3u §9 mandatory telemetry. Both the status clause and Phase 0 "no production emitter" are under PSS-5 (OTD-11) |

\* `decisions/README.md` lists nine ADRs as "Approved in principle, subject to text verification" (the batch was twelve). Verbatim RCA#86: "The batch ADR text verification is accepted based on the supplied report." Whether that converts the nine to full approval is Q-13.

## 5. Stage 1 decisions (RCA#797, RCA#813, RCA#820)

| ID                 | Pointer                                                                                   | Class                                |
| ------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------ |
| W1–W5              | Capture, clarify, reject, resume, honest unavailability                                   | A (scope); placement under PSS-7     |
| D-A                | Partial address via PM; confirm even one candidate; no Communicator cache or AI selection | D (Stage 1). Permanent part: ADR-014 |
| D-B                | `followUpLocalDate` in Core records; no Task due-date or reminder writes                  | D                                    |
| D-C                | Core proposals only in the Core schema                                                    | D. Conflict with D157: Q-22          |
| D-D                | Synthetic test environment; proposal before S1G1; WP-PM-1 separate                        | D                                    |
| D-E                | Sequencing superseded by RCA#820 §3. The start-gate clause stays active                   | E / D                                |
| S1-A…S1-F, IDEM    | Flag scope, server time, binding, lifecycle, durability, isolation, idempotency           | A                                    |
| U-1, U-3, U-4, U-5 | Routes, least-privilege DB, cleanup, AI limits                                            | D                                    |
| U-2                | Step B thresholds                                                                         | F                                    |
| R-A                | BASE stands (B); sequencing superseded (E)                                                | B / E                                |
| R-B, R-C           | Idempotency scope; client timestamps never authoritative                                  | A                                    |
| R-D                | No generic agent framework or extra services "as part of this amendment"                  | D (PSS-6)                            |
| K1, K7             | Exact-file `.prettierignore`; verbatim only from transcripts                              | B                                    |
| K2, K3, K4         | `coordinatorContext`; label snapshot; dependency in WP-S1-3                               | D                                    |
| K5                 | U-5 replaces the context-assisted step (Stage 1)                                          | D                                    |
| K6, K9; K8         | Ten-step sequence (PSS-7); WP-S1-0 seventh file                                           | D                                    |

## 6. t3u affected-decision index

PSS status is single-sourced in ACTIVE_DEVELOPMENT_PLAN §6 (for PSS-1–14, `strategy/STAGE1_RECONCILIATION.md` §2 row S-n holds the background). The decision ids are `strategy/OPEN_TECHNICAL_DECISIONS.md` OTD-nn.

| t3u §                                     | Affects                                                                                           | Handling                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| §3 sequence                               | RCA#813 §3–§4, §6; RCA#820 §3, §5; RCA#797 §1 and D-E; t1u §10; MASTER §27–§29                    | PSS-1–3, PSS-7, PSS-8 (OTD-06), PSS-15             |
| §4 engine; Core task history              | R-D, MASTER §5, ADR-001, D157, ADR-002, ADR-020                                                   | PSS-6, PSS-14, PSS-17; Q-29, Q-37 (OTD-02, OTD-07) |
| §4 and §13 approvals for browser steps    | RCA#127 §2 (one mechanism); ADR-014                                                               | Q-33, Q-35                                         |
| Stop and report routes                    | K2; U-1                                                                                           | PSS-16                                             |
| §5 execution preference                   | RCA#813 §3 hierarchy                                                                              | PSS-1                                              |
| §8–§10 history, telemetry, reporting      | ADR-021 (status and no production emitter), DATA_RETENTION (D113), RCA#813 §5, U-2                | PSS-4, PSS-5 (OTD-11), Q-37                        |
| §11 optimization from operational data    | Operational telemetry never promoted into learning input (D113); observation-only learning (D155) | PSS-5, Q-34                                        |
| §13 traces and provider recordings        | Telemetry payload limits (D114); no session replay or tracking vendor (D115)                      | Q-34 (OTD-01, OTD-11)                              |
| §15 first milestone environment           | S1-F, D-D, S1G7, ADR-015                                                                          | Q-36                                               |
| §8 instruction description; §12 retention | Stage 1 §5.7 raw input (also D162); DATA_RETENTION 30-day rule                                    | PSS-11 (OTD-10), PSS-12 (OTD-12)                   |
| §12 memory                                | ADR-007                                                                                           | Compatible (extends)                               |
| §13 security                              | GOVERNANCE §6 (BX); U-5/K5                                                                        | Additive controls; PSS-9 (OTD-15)                  |
| §14 packages                              | DLB order                                                                                         | PSS-7                                              |
| §17 Android                               | A9_0 device verification `adb install`; RCA#797 §5                                                | PSS-13 (OTD-19)                                    |
| §2 workflows involving external actions   | Android ruling §11, RCA#782 §3, Stage 1 exclusions; Craigslist and BC MLS terms                   | Q-30, PSS-10 (OTD-09, OTD-17)                      |

## 7. Reconciliation items (no change made)

- The README calls five files "byte for byte" that are not exact (Q-11). Two of them are condensed: PREP and CONSOLIDATED.
- The `rocket-core/README.md` phase table is stale: 0G is closed (RCA#782), and 0H and 0I are unknown.
- `OPEN-DECISIONS.md` is stale. Retiring it and treating deliverable 21 as historical are **proposals** (Q-14).
- Non-ruling follow-ups:
  - the PDT short name;
  - `docs/DEPLOYMENT.md` naming `b86d437`;
  - the stale alias inventory (never delete historical deployments);
  - which Android build is on the phone (before S1G4);
  - in-process accept versus HTTP (only if ADR-019's recommendation is rejected);
  - the PM security review (`evidence/production-pm.md`) before any production PM access;
  - the private `rocket-pm-dashboard-app` repository (do not modify or delete).
