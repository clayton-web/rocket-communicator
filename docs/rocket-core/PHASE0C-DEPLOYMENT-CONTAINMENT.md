# Phase 0C — deployment containment proposal

Not applied. No setting was changed. D2 requires a reviewed mechanism before CI repair or a documentation merge. Recommendation below is for Clayton to accept or reject.

## Recommendation

Use a dedicated Git branch `release` as the only branch Vercel may deploy to Production, and turn on GitHub branch protection for both `main` and `release`. Day-to-day merges land on `main` and produce Preview deployments only. Production moves when someone merges or fast-forwards `main` into `release` under the D9 checklist.

This is the option that does not depend on a Vercel feature this repository has not demonstrated. `docs/DEPLOYMENT.md` already says the production alias does not move by itself when `autoAssignCustomDomains=false`, and also says an ordinary push to `main` promotes. Those two statements need the dashboard to show which branch is Production. Until that is confirmed, changing the Production branch off `main` is the containment that matches the written risk.

## Option 1 — Production branch is `release` (recommended)

**Who.** Clayton, in the Vercel project `rocket-communicator-web` and in GitHub branch settings.

**Steps.**

1. Confirm the current Production branch and the SHA on the public host. Write them into [PHASE0B-BASELINE.md](PHASE0B-BASELINE.md).
2. Create `release` from the SHA that is actually serving production, not from a guess. If that SHA is `b86d437`, branch from there. If the dashboard shows `7f6bf2f`, branch from there.
3. In Vercel, set the Production branch to `release`. Leave `main` as a preview branch.
4. Push nothing else. Confirm a no-op: the public host SHA is unchanged.
5. On GitHub, protect `release`: no direct pushes, pull request required, no force-push. Add the same push restriction to `main` so agents cannot push production-bound commits sideways.
6. Required status checks on `main` wait until Phase 0E, after CI is green, so a red check cannot block the containment itself.

**Rollback.** Set the Vercel Production branch back to `main`. Do not delete `release` until the public host is confirmed.

**Tradeoff.** Two branches to explain. Preview still deploys from `main`, which is acceptable. A mistaken Production-branch setting is visible and reversible. Cost is owner time, not a new vendor.

## Option 2 — Ignored build while a pull request is the only path

**Who.** Clayton, Vercel project settings.

**Steps.** Add an ignored build step that skips Production builds unless the git ref is `release`, and keep GitHub pull requests required. Vercel documents ignored builds as a project setting or `vercel.json` `ignoreCommand`. Changing `vercel.json` is an application-repo change and must not ride inside PR #1.

**Rollback.** Remove the ignore command.

**Tradeoff.** Easy to mis-configure so production builds nothing, or so `main` still builds. A command in `vercel.json` is itself a change that deploys if `main` is still Production. That is why this option is second.

## Option 3 — GitHub ruleset plus Vercel deployment protection

**Who.** Clayton, if the GitHub plan includes rulesets, and in Vercel deployment protection.

**Steps.** Ruleset on `main`: pull request required, block pushes, restrict bypass to Clayton. In Vercel, require a manual promotion for production deployments.

**Rollback.** Disable the ruleset. Turn promotion back to automatic only on purpose.

**Tradeoff.** Best long-term pair with option 1. It is not the first step if the account cannot create rulesets. Phase 0E already says to report that blocker. Deployment protection that only gates comments does not stop a build.

## What this proposal does not do

It does not merge PR #1. It does not repair CI. It does not choose the public-host SHA. Clayton performs the setting change after reading the dashboard SHA.
