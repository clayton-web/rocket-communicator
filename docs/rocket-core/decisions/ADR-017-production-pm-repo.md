# ADR-017 — Confirm which Git repository deploys production PM

| Field    | Value                                                                       |
| -------- | --------------------------------------------------------------------------- |
| Date     | 2026-11-28                                                                  |
| Status   | Approved — Phase 0 basis (D6)                                               |
| Approval | Approved as a verification approach. Repository identity is not conclusive. |

## Problem

Two repositories exist. Public `rocket-pm-dashboard` at `886ddbd` contains the property model and the context API. Private `rocket-pm-dashboard-app` at `754c5d83` is a 4 May 2026 inbox schema with no `Property` model. Rocket Logic says Vercel project `rocket-pm-dashboard-app` serves `https://www.rocketlogic.ca/dashboard/*` (`clayton-web/rocketlogic/docs/deployment-ownership.md`) and names a local folder, not a Git remote.

## Alternatives

1. Treat public `rocket-pm-dashboard` as the code to integrate, and verify the Vercel project before any production call.
2. Treat the private May 2026 repository as production and ignore the public schema.
3. Integrate only against a database the owner names, and make no production call until the binding is confirmed.

## Ruling (D6): APPROVE

The verification approach is approved. Public `rocket-pm-dashboard` is associated with Vercel project `rocket-pm-dashboard-app` by homepage, cron path, and Rocket Logic rewrites. That is supporting evidence, not proof of the deployed repository or commit.

Before any live PM read, confirm: Vercel project, Git binding, production branch, deployed SHA, domain and route, environment configuration, authentication, that access is read-only, and which database is authoritative. Do not assume private `rocket-pm-dashboard-app` (`754c5d83`, 4 May 2026) is obsolete. If it is stale, document that. Do not delete or modify it in this pass.

The public repository was scanned for committed secrets: no `.env` file, only `.env.example`; credential tests generate `pmctx_` tokens and do not commit a live secret. That scan is not a complete secret audit. See [evidence/production-pm.md](../evidence/production-pm.md).

## Recommended approach

Alternative 3 for any execution. Read contracts from the public repository. Do not call production PM.

## Rationale

Calling the wrong deployment would either 404 or hit an old inbox app. The code evidence favors the public repository. The deploy document favors a project name that matches the private repository. Both cannot be assumed.

## Dependencies

Owner confirmation, or a read-only look at the Vercel project's connected Git repository.

## Consequences

Stage 1 contract work can proceed. Stage 1 production reads cannot.
