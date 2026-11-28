# 17. Phase 0 plan

Replaces the earlier order. Ruling §6 and §7. This pull request is Phase 0A only.

## Order

### 0A — Documentation revision (this pass)

1. Documentation gaps filled.
2. Rulings recorded.
3. Rocket Dev boundary added.
4. ADR matrix updated.
5. Open decisions listed.
6. PR #1 stays documentation-only.

No implementation and no deployment.

### 0B — Production baseline

Record production SHA, main SHA, PR base and head, communicator and PM Vercel bindings, PM production SHA, the production-to-main difference, unreleased application changes, and deployment triggers. Read-only. No test push. What could be read without a dashboard is in [PHASE0B-BASELINE.md](../PHASE0B-BASELINE.md). The rest is marked for Clayton.

### 0C — Deployment containment

Before any CI repair or docs merge: an approved safeguard, no unauthorized pushes to `main`, review where practical, the configuration verified, and the release process written down. Required checks wait until after CI repair. Proposal, not applied: [PHASE0C-DEPLOYMENT-CONTAINMENT.md](../PHASE0C-DEPLOYMENT-CONTAINMENT.md).

### 0D — Isolated CI repair

Separate branch. Timezone expectation repair, conformance fixtures, scheduling audit follow-up, Android SDK setup, web job restored, all four jobs green. A real scheduling defect is a separate proposal. No production deploy. Described in [ci/CI-REPAIR.md](../ci/CI-REPAIR.md).

### 0E — Main protection

After the checks exist: require them, require review, block direct pushes, restrict bypass, verify, and document emergencies. If GitHub cannot do that, report the blocker.

### 0F — Integrate CI and documentation

1. Merge the approved CI repair under containment.
2. Update PR #1 onto that main.
3. Re-run the four checks.
4. Final doc review.
5. Clayton authorizes the merge.
6. Merge PR #1.
7. Verify the resulting main SHA.

Do not release accumulated application changes without a separate authorization. If production is meant to stay still, verify that it stayed still.

### 0G — Pure module

Only after a separate implementation authorization. `packages/rocket-core` with the scope and the non-goals in ruling §6 Phase 0G, including import-boundary enforcement and the listed unit tests. No routes, migrations, live reads, writes, model calls, notification delivery, or agent automation.

### 0H — PM stub rename

Separate PM change after the reference inventory in ruling §6 Phase 0H. May proceed in parallel with 0G. Not combined with a schema redesign. Production deploy of the rename is separately authorized.

### 0I — Exit

Formal Phase 0 review before Stage 1. Completion is not a claim that Core is operational.

## Exit criteria

Phase 0 is complete only when all of the following are true:

1. The revised architecture is approved.
2. Applicable ADRs have recorded rulings.
3. Outstanding consequential decisions are identified.
4. Production repository bindings are verified.
5. Production and main SHAs are recorded.
6. Unreleased application changes are understood.
7. Production deployment safeguards are verified.
8. Main branch protection is operational.
9. All four required CI checks pass.
10. Timezone behaviour and runtime limitations are documented.
11. Reminder delivery remains disabled.
12. Core module boundaries are enforced.
13. Initial capability contracts are established.
14. Initial authorization contracts are established.
15. Initial entity reference contracts are established.
16. Core persistence ownership and proposed location are documented.
17. AI cost and observability contracts are documented.
18. The owner-person capability gap is documented.
19. PM naming conflicts are resolved or have an approved, non-blocking remediation plan.
20. Required pure-module tests pass.
21. No unauthorized production deployment has occurred.
22. No unauthorized production data modification has occurred.
23. Rocket Dev's future architectural boundary is documented.
24. Stage 1 scope, dependencies, and acceptance criteria are prepared.
25. Clayton explicitly authorizes progression to Stage 1.

This pass completes the documentation parts of 2, 3, 10, 16, 17, 18, and 23, and prepares 5 and 6 with the gaps marked. It does not complete Phase 0.

## Conflicts and resolutions

| #   | Conflict                                | Resolution                                                                            |
| --- | --------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | Permanent context-free reasoning        | D3: first pass only. Later targeted context is allowed                                |
| 2   | Permanent manual property confirmation  | D4: software verification always; explicit confirmation is initial and ambiguity-only |
| 3   | Global Vancouver timezone               | D5: configurable IANA; Vancouver is the default                                       |
| 4   | Self-referential timezone tests         | D5: behavioural tests plus independent conformance fixtures                           |
| 5   | CI repair before deployment containment | D2: containment first                                                                 |
| 6   | Deferring persistence ownership         | Database ruling: document the schema contract now; create tables later                |
| 7   | Service identity versus user authority  | D7: the credential does not authorize the user                                        |
| 8   | Missing owner-person record             | 4.4: capability gap. No Core owner table. No Stage 1 owner product                    |
| 9   | Missing Rocket Dev boundary             | §5: boundary only. No implementation. Does not delay the MVP                          |

No conflict was found with the module-first architecture, the code-defined registry, deterministic property matching, the initial level 2 cap, or separating schedule from delivery.
