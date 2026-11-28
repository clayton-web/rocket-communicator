# ADR-015 — Protect production branches before Core routes or migrations

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Master document §32 and §25 require that production deployment not happen through routine development. Finding 5 is verified in [47-current-state-verification.md](../47-current-state-verification.md): GitHub branch protection on communicator `main` is off, and the operations document says a push to `main` builds and promotes with no inspection gate.

## Alternatives

1. Enable GitHub branch protection and required reviews on communicator `main`, and keep Core code off `main` until that exists.
2. Rely on developer discipline and the existing "do not push main" instruction.
3. Move the production branch to a different name and leave `main` unprotected.

## Recommended approach

Alternative 1, performed by the owner in GitHub. This pull request does not change protection. No Core route or migration merges until protection is on, or until the owner records a different release rule in writing.

## Rationale

The repository already records a schema incident that reached production because `main` promotes automatically (`docs/DEPLOYMENT.md` § Deploying a commit that is not on `main`). Alternative 2 is the control that failed. Alternative 3 is easy to get wrong while Vercel is still watching `main`.

## Dependencies

Owner access to GitHub branch settings and to the Vercel project. CI already runs on pull requests (`.github/workflows/ci.yml`).

## Consequences

Feature work continues on pull requests. Preview deployments are not production (`docs/DEPLOYMENT.md`). Agents still may not deploy.
