# Rocket Core architecture review

**Status: proposal for review. This folder is not product law.**

These documents revise the accepted three-stage plan so Rocket Core is an independent conversational intelligence and orchestration platform. They do not amend [PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md), [AI_CONSTITUTION.md](../AI_CONSTITUTION.md), or [DECISIONS.md](../DECISIONS.md). Under the communicator authority model, a document that is not named there sits below authority ([PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md) § Authority model). Nothing here authorizes implementation, migrations, staging changes, or production deploys.

Implementation waits for the owner's explicit approval of the decisions in [10-decisions-for-approval.md](10-decisions-for-approval.md).

Reviewed 28 November 2026. No application code was changed.

## How to read this

| Marker         | Meaning                                                                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Verified**   | Behaviour read in a repository file on the commit named below.                                                                                                        |
| **Proposed**   | Target design. Not implemented.                                                                                                                                       |
| **Unverified** | The file or deployment fact was not available, or was not opened.                                                                                                     |
| **Conflict**   | The proposal disagrees with current communicator product law or with another app's existing design. Shipping it requires an explicit decision, not a silent doc edit. |

## Deliverables

| #   | Document                                                     | Covers                                                   |
| --- | ------------------------------------------------------------ | -------------------------------------------------------- |
| 1   | [01-system-architecture.md](01-system-architecture.md)       | Revised system architecture                              |
| 2   | [02-capability-matrix.md](02-capability-matrix.md)           | Current-state versus target-state capability matrix      |
| 3   | [03-data-ownership.md](03-data-ownership.md)                 | Proposed database entities and source-of-truth ownership |
| 4   | [04-integration-contract.md](04-integration-contract.md)     | Application integration contract                         |
| 5   | [05-ai-vs-software.md](05-ai-vs-software.md)                 | AI versus conventional software                          |
| 6   | [06-memory.md](06-memory.md)                                 | Memory capture, validation, and retrieval                |
| 7   | [07-permissions-autonomy.md](07-permissions-autonomy.md)     | Permission and autonomy model                            |
| 8   | [08-security-safeguards.md](08-security-safeguards.md)       | Security and production deployment safeguards            |
| 9   | [09-phased-plan.md](09-phased-plan.md)                       | Phased plan and acceptance criteria                      |
| 10  | [10-decisions-for-approval.md](10-decisions-for-approval.md) | Decisions that need the owner's approval                 |

## What was read

| Repository                                    | Access                                                                            | Commit reviewed                                                         | What it is, verified                                                                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `clayton-web/rocket-communicator` (this repo) | Full working tree                                                                 | `7f6bf2f`                                                               | Personal mobile-first follow-through system. Next.js on Vercel is the only backend. Android is the primary client. |
| `clayton-web/rocket-pm-dashboard`             | Public clone of `main`                                                            | `886ddbd8ac12d53fccd247a6289bec8559f685a7`                              | PM operations app: properties, tenancies, maintenance, inbox, read-only context API aimed at the communicator.     |
| `clayton-web/rocketlogic`                     | Public clone of `main`                                                            | `76c188b6a0e26f694ad61ff82a0bb766220cf133`                              | Marketing site. Rewrites `/dashboard/*` and `/inspection/*` to other Vercel projects.                              |
| `clayton-web/rocket-inspection-app`           | GitHub API read of `main`. Anonymous `git clone` returned "repository not found". | `57de39e36495ef2d31489948af1f73f67bf71894`                              | Offline-first inspection PWA. Files opened are verified. The database table list was not enumerated.               |
| `clayton-web/rocket-pm-dashboard-app`         | GitHub API read of `main`. Anonymous `git clone` returned "repository not found". | `754c5d831b453bba29236022de9fa3f5f77c90bf` (initial commit, 4 May 2026) | Small Phase 0 inbox schema. It is not the September 2026 PM codebase.                                              |

## Which PM codebase is current

Two repositories share the PM dashboard name.

- **Verified current product code** is public `rocket-pm-dashboard` (`886ddbd`). It contains `Property`, `Tenancy`, `MaintenanceRequest`, the read-only context API, and the Phase 0 stubs named "Rocket Core". See `clayton-web/rocket-pm-dashboard/README.md` and `prisma/schema.prisma`.
- **Verified older snapshot** is private `rocket-pm-dashboard-app` at its only commit. `prisma/schema.prisma` there has users, organizations, Gmail threads, and AI draft tables. It has no `Property` or `MaintenanceRequest` models.
- **Unverified deploy binding.** `clayton-web/rocketlogic/docs/deployment-ownership.md` says production `/dashboard/*` is the Vercel project `rocket-pm-dashboard-app`, and names a local folder "Clay's Dashboard", not a GitHub repository. This review did not open Vercel, so it does not claim which Git repo that project builds.

PM findings below cite `rocket-pm-dashboard` unless a sentence names the private app.

## Practical milestones retained

The accepted stages stay, in this order:

1. Property-linked task capture, generalized as the first slice of entity resolution.
2. Read-only PM dashboard intelligence.
3. Approved maintenance request creation, only after the safeguards in [08-security-safeguards.md](08-security-safeguards.md).

Stages 2 and 3 depend on the PM dashboard as the system of record. They do not copy its database into Core.
