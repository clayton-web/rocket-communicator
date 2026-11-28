# ADR-017 — Confirm which Git repository deploys production PM

| Field    | Value        |
| -------- | ------------ |
| Date     | 2026-11-28   |
| Status   | Proposed     |
| Approval | Not approved |

## Problem

Two repositories exist. Public `rocket-pm-dashboard` at `886ddbd` contains the property model and the context API. Private `rocket-pm-dashboard-app` at `754c5d83` is a 4 May 2026 inbox schema with no `Property` model. Rocket Logic says Vercel project `rocket-pm-dashboard-app` serves `https://www.rocketlogic.ca/dashboard/*` (`clayton-web/rocketlogic/docs/deployment-ownership.md`) and names a local folder, not a Git remote.

## Alternatives

1. Treat public `rocket-pm-dashboard` as the code to integrate, and verify the Vercel project before any production call.
2. Treat the private May 2026 repository as production and ignore the public schema.
3. Integrate only against a database the owner names, and make no production call until the binding is confirmed.

## Recommended approach

Alternative 3 for any execution. Alternative 1 for reading contracts, because that is where the context API and maintenance model actually are. This review did not open Vercel project settings.

## Rationale

Calling the wrong deployment would either 404 or hit an old inbox app. The code evidence favors the public repository. The deploy document favors a project name that matches the private repository. Both cannot be assumed.

## Dependencies

Owner confirmation, or a read-only look at the Vercel project's connected Git repository.

## Consequences

Stage 1 contract work can proceed. Stage 1 production reads cannot.
