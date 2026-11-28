# 22. Risks, assumptions, and technical limitations

**Treatment:** this list is foundational contract only now. Mitigations that change GitHub or Vercel are owner actions (ADR-015), not part of this pull request.

## Risks

| Risk                                                               | Evidence                                                             | Mitigation                                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A merge to communicator `main` deploys production                  | Finding 5                                                            | Do not merge until the owner authorizes it. Protect `main` before code                |
| The name "Rocket Core" in PM is implemented as a property database | `lib/integrations/rocket-core/client.ts`                             | ADR-011                                                                               |
| Public maintenance POST is used as the stage 3 API                 | `app/api/maintenance/route.ts` has no idempotency key                | ADR-010 forbids that binding                                                          |
| Memory is pushed into the first-pass prompt                        | AI constitution forbids it                                           | ADR-006                                                                               |
| Two PM codebases                                                   | ADR-017                                                              | No production PM call until the owner confirms the Git remote                         |
| Documented production SHA may be stale                             | `docs/DEPLOYMENT.md` records live SHA `b86d437`. `main` is `7f6bf2f` | This review did not open the Vercel dashboard. Do not treat the table as a live probe |
| Preview of this pull request is mistaken for a Core environment    | Vercel commented on PR 1                                             | Preview has no Core behavior. Do not promote it (`docs/DEPLOYMENT.md`)                |
| In-process PM rate limits                                          | Context contract                                                     | Acceptable for a demonstration. Not a commercial scale plan                           |
| Phone numbers do not resolve properties                            | Context contract § Unsupported signals                               | Messages-only captures will ask for a property                                        |
| Owner entity and contractor entity do not exist                    | PM schema                                                            | Stage 1 can name an owner email only as display text from the property, not as an id  |
| Inspection offline model                                           | `docs/current-architecture.md`                                       | Core stays off the draft path                                                         |

## Assumptions

- The owner wants the three stages to use the existing PM dashboard and communicator, not new applications.
- One organization is enough for the personal demonstration if the column exists.
- "Remind me tomorrow" in stage 1 is satisfied by a confirmed task plus a recorded follow-up, without sending mail, until ADR-009's send path is separately approved.
- The architecture director's document supersedes the previous draft in this pull request where they differ. It does not silently amend communicator product law.

## Limitations

- Anonymous git clone of the two private repositories failed. Findings about them use the GitHub API.
- Inspection table names were not enumerated.
- No production credential, Vercel project binding, or live flag was read from a dashboard.
- Branch protection was read from the GitHub API for communicator `main` only.
- End-to-end "operational" status is claimed only where `docs/DEPLOYMENT.md` or `docs/WORKFLOWS.md` already says so. Code plus tests is not treated as production operation (§42).
