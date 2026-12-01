ROCKET CORE — ARCHITECTURAL QUALITY AND DOCUMENTATION DIRECTIVE

Status: Proposed standing review standard.

Objective: Establish a clear, concise, comprehensive and internally consistent architectural foundation that remains maintainable as Rocket Core expands.

1. Review Standards

All future architectural proposals, implementation reports and documentation revisions must be evaluated for:

- Architectural consistency.
- Contradictory requirements.
- Ambiguous terminology.
- Duplicate requirements.
- Unnecessary complexity.
- Unclear component ownership.
- Security and operational risks.
- Speculative infrastructure.
- Scope creep.
- Unnecessary AI usage.
- Maintainability and extensibility.
- Unverified assumptions.

Thoroughness is required. Excessive documentation is not.

2. Authoritative Sources

Every architectural requirement should have one identifiable authoritative source.

Avoid restating complete requirements across the master document, ADRs, scope documents and implementation proposals.

The intended documentation responsibilities are:

- Master architecture: system-wide principles, boundaries and product direction.
- ADRs: specific architectural decisions and their rationale.
- Scope documents: stage-specific deliverables, exclusions and acceptance criteria.
- Rulings: historical decisions, clarifications and approved amendments.
- Implementation proposals: how an approved scope will be implemented.
- Implementation reports: what was actually built, tested and verified.
- Operational policies: configurable limits, permissions, retention periods and deployment controls.

Preserve historical records. Do not silently rewrite or delete previous decisions.

Where a later decision supersedes an earlier one, explicitly identify the superseded requirement and the current authoritative decision.

3. Contradiction Review

Before recommending architectural approval, identify conflicts between:

- The master architecture and ADRs.
- Different ADRs.
- Previous rulings and current proposals.
- Stage-specific scope and long-term product direction.
- Architectural requirements and actual implementation.
- Security requirements and existing legacy functionality.
- Approval requirements and autonomy policies.
- Data ownership and persistence responsibilities.

Do not silently resolve material contradictions.

Report the conflicting requirements, their source references, practical consequences and recommended resolution.

If no contradictions are identified, state which documents and requirements were actually reviewed.

4. Language and Terminology

Use precise, consistent terminology.

Clearly distinguish:

- Mandatory requirements.
- Recommended approaches.
- Optional capabilities.
- Deferred capabilities.
- Prohibited actions.
- Unresolved decisions.
- Verified implementation facts.
- Assumptions.

Avoid vague language where it affects security, architecture, execution or acceptance.

Use MUST, SHOULD and MAY consistently in normative requirements.

Do not use different terms for the same architectural component unless the distinction is intentional and documented.

5. Authorization Clarity

Distinguish between:

- Architectural direction accepted.
- Scope accepted.
- Implementation authorized.
- Implementation accepted.
- Merge authorized.
- Deployment authorized.
- Feature activation authorized.
- Live-data access authorized.

Architectural acceptance does not constitute Clayton's operational authorization.

Routine engineering decisions within an authorized scope should not require individual architectural approval unless they introduce a material deviation or risk.

6. Complexity Control

Before proposing a new service, database, dependency, abstraction, framework or AI component, establish:

- What problem it solves.
- Why existing functionality is insufficient.
- Whether a simpler approach is available.
- Its maintenance and operational costs.
- Its effect on existing architectural boundaries.

Prefer existing software and deterministic execution.

Use AI only where it provides meaningful capability beyond conventional software.

Do not build speculative infrastructure solely to accommodate hypothetical future requirements.

7. Documentation Consolidation

During the next authorized documentation review, assess whether the existing architecture would benefit from a concise current-decision index.

The index should reference authoritative requirements rather than duplicate them.

Identify:

- Duplicate requirements.
- Contradictory requirements.
- Outdated requirements.
- Superseded decisions.
- Unclear ownership.
- Ambiguous terminology.
- Missing cross-references.
- Temporary policies incorrectly treated as permanent architectural requirements.

Return findings and recommended corrections for review.

Do not undertake a broad documentation rewrite without separate authorization.

This activity must not unnecessarily delay Phase 0G or Stage 1 implementation.

8. Future Review Format

Architecture review submissions should contain:

1. Decision requested.
2. Relevant architectural references.
3. Proposed approach.
4. Verified supporting evidence.
5. Contradictions, risks and deviations.
6. Unresolved decisions.
7. Acceptance criteria.
8. Authorization boundary.

Include additional detail only where necessary to support a decision.

Avoid repeating established requirements that can be referenced directly.

9. Standing Principle

Rocket Core must remain understandable, maintainable, secure and extensible.

Every architectural decision should reduce ambiguity or solve a demonstrated problem.

The objective is not to produce more documentation. It is to produce better software supported by reliable documentation.

10. Authorization Boundary

This directive establishes a proposed review and documentation standard.

It does not authorize repository changes, architectural restructuring, ADR amendments, implementation, merges, deployments or feature activation.

Any material changes to existing approved decisions must be returned to the Architecture Director for review and receive the applicable Clayton authorization.
