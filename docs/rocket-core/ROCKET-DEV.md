# Rocket Dev boundary

Ruling §5. Documentation only. No coding-agent gateway, no automated edits, and no production deploy are authorized. This boundary must not delay the three-stage MVP.

## Responsibility

Rocket Dev is the future ability to notice, from conversation, that a software change is worth making, to evaluate it, and to coordinate that work through Rocket Core. It does not own product law, customer records, or production release.

## Relationship to Rocket Core Architecture

The Rocket Core Architecture Grok Bot remains the architectural coordinator. Rocket Dev does not replace that role, does not approve ADRs, and does not merge pull requests. Architecture protects integrity. The user remains the authority (master document §37).

## Relationship to Cursor and other coding agents

Cursor agents, including this one, implement only an assigned documentation or, later, an authorized code slice. They do not start each other from a customer conversation. Whether Cursor or Grok can be invoked as a tool from a product workflow is unverified. No such capability is registered.

## Reserved namespace

Capability ids under `dev.*` are reserved and empty. Examples that must not be implemented in Phase 0: `dev.change.propose`, `dev.agent.start`, `dev.pull_request.merge`, `dev.production.deploy`.

## Permissions

A `dev.*` capability, when it exists, is at least approved-execution. It cannot use a customer tenant's data as a prompt by default (ADR-021). It cannot deploy. It cannot bypass ADR-015.

## Telemetry

Future opportunity analysis may use the ADR-021 field list. It does not log prompts or tenant content by default.

## Gateway

A later gateway between Core and a coding agent is a separate design. It is out of Phase 0 and out of Stages 1–3. The MVP path does not call it.

## Constraints when Rocket Dev is eventually implemented

Finding 2.4 of the Phase 0A review. Not implemented now.

- Coding agents work in isolated branches or worktrees.
- Development authorization is not merge authorization.
- Merge authorization is not production release authorization.
- Production release stays a separate controlled operation. The `release` branch direction exists so that distinction can be enforced.
- Coding agents must not be able to change their own deployment safeguards.
- A new capability does not become operational until it is verified and registered.
- Cursor and Grok integration remains subject to technical verification. No agent may start another from a customer conversation in this phase.

## Scope note (EDD-33, AM-12)

One read-only capability, `dev.assignment.propose`, is permitted. It returns a proposed assignment and executes nothing. Every other statement in this file still binds: no gateway, no automated edits, and no branches, pushes, merges or deploys. `dev.*` is otherwise reserved. Source: [rulings/WP_GOV_2_DELTA_ACCEPTANCE_VERBATIM.md](rulings/WP_GOV_2_DELTA_ACCEPTANCE_VERBATIM.md); register [DECISION_REGISTER.md](DECISION_REGISTER.md) §2a.
