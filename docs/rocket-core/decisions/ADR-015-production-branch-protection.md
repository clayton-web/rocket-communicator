# ADR-015 — Protect production branches before Core routes or migrations

| Field    | Value                                                                                   |
| -------- | --------------------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                              |
| Status   | Modified — Phase 0 basis (D2, D9)                                                       |
| Approval | Required checks and review are approved. Timing is modified. Not a merge authorization. |

## Problem

Master document §32 and §25 require that production deployment not happen through routine development. Finding 5 is verified in [47-current-state-verification.md](../47-current-state-verification.md): GitHub branch protection on communicator `main` is off, and the operations document says a push to `main` builds and promotes with no inspection gate.

## Alternatives

1. Enable GitHub branch protection and required reviews on communicator `main`, and keep Core code off `main` until that exists.
2. Rely on developer discipline and the existing "do not push main" instruction.
3. Move the production branch to a different name and leave `main` unprotected.

## Ruling (D2): MODIFY. Ruling (D9): APPROVE WITH ADDITIONAL CONDITIONS

Required checks and mandatory review for communicator `main` are approved. Branch protection alone does not contain production deployment. Containment must exist before any CI repair or documentation merge that could deploy.

Reported SHAs at the time of the ruling: production `b86d437`, main `7f6bf2f`. Phase 0B re-checks those against the GitHub Deployments API. Merging this documentation pull request can deploy application commits that are on `main` and not yet on the live alias.

D9: PR #1 may merge only after all ten conditions: documentation revisions done, rulings recorded, CI green, main protected, production SHA confirmed, main SHA confirmed, production-to-main difference reviewed, deployment safeguard verified, PR rebased or compared to the latest main, and Clayton's explicit merge authorization. A documentation merge is not authorization to release unrelated application changes. If deployment is safely gated, the docs merge can proceed without a production release after that explicit approval.

Required check names to bind, after they are consistently reported: contracts, domain, web, android. Administrative bypass must be restricted and documented.

## Recommended approach

Do not treat branch protection as the containment mechanism. Propose and review a deployment gate first (see [PHASE0C-DEPLOYMENT-CONTAINMENT.md](../PHASE0C-DEPLOYMENT-CONTAINMENT.md)). This pull request does not change GitHub or Vercel settings and does not merge.

## Rationale

The repository already records a schema incident that reached production because `main` promotes automatically (`docs/DEPLOYMENT.md` § Deploying a commit that is not on `main`). Alternative 2 is the control that failed. Alternative 3 is easy to get wrong while Vercel is still watching `main`.

## Dependencies

Owner access to GitHub branch settings and to the Vercel project. CI already runs on pull requests (`.github/workflows/ci.yml`).

## Consequences

Feature work continues on pull requests. Preview deployments are not production (`docs/DEPLOYMENT.md`). Agents still may not deploy.
