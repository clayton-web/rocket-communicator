# CI repair proposal

Proposal only. Do not apply it. Implementation and merge need a later authorization, and only after Phase 0C containment is in place. No reminder delivery and no scheduling-code change are included.

## Failing tests and root cause

Run `46129530499` on `b72622e`, domain job, seven failures, all in timezone assertions:

| #   | Test                                                       | Expected                   | Received                   |
| --- | ---------------------------------------------------------- | -------------------------- | -------------------------- |
| 1   | `reminder-occurrence.test.ts` fall transition, 2026-11-01  | `2026-11-01T17:00:00.000Z` | `2026-11-01T16:00:00.000Z` |
| 2   | same file, fall gap is 25 hours                            | `90000000`                 | `86400000`                 |
| 3   | same file, repeated wall time kind                         | `repeated_earliest`        | `exact`                    |
| 4   | same file, minutes inside the repeated hour                | `repeated_earliest`        | `exact`                    |
| 5   | `reminder-schedule.test.ts` advance across the fall change | `2026-11-01T17:00:00.000Z` | `2026-11-01T16:00:00.000Z` |
| 6   | same file, overdue day 2026-12-26                          | `2026-12-26T17:00:00.000Z` | `2026-12-26T16:00:00.000Z` |
| 7   | same file, 09:00 across both 2026 transitions              | `2026-11-01T17:00:00.000Z` | `2026-11-01T16:00:00.000Z` |

Root cause: the tests assume Vancouver falls back to UTC−8 on 1 November 2026. IANA tzdb-2026e `northamerica`, Zone `America/Vancouver`, ends daylight-saving rules at `2026 Nov 1 2:00` and continues at standard offset `-7:00` with no DST rule. The comment cites the B.C. government notice that the 8 March 2026 spring-forward is the last clock change (`https://news.gov.bc.ca/releases/2026AG0013-000209`, as quoted in that tzdb file). 09:00 local on 1 November 2026 and 26 December 2026 is therefore 16:00 UTC. The offset does not change at the November instant, so there is no repeated hour. This reading is from the tzdb source text, not from `Intl`.

ICU 78.3 matches that offset. Matching ICU is not the proof. The fixture below is the proof to encode.

## Proposed test changes

Behavioural tests stay: 09:00 local is the scheduled wall time; adding calendar days does not use a fixed 24-hour millisecond step; an unsupported zone is rejected.

Replace the seven offset assertions with a fixture file whose comments cite tzdb-2026e lines for `America/Vancouver` (the `-7:00` rule after `2026 Nov 1 2:00`). Assert those instants. Do not compute the expected UTC time by calling the same `Intl` function the implementation uses.

Add a runtime probe test that fails if `America/Vancouver` on `2026-12-26T16:00:00.000Z` is not 09:00 local. That detects an old ICU. It does not define the expected offset; the fixture does.

Also update presentation tests that still expect a PST label on 1 November 2026 (`apps/web/__tests__/p1-4-presentation.test.ts`, `apps/web/__tests__/recipient-capability-page.test.tsx`) so they do not require a fall-back that tzdb-2026e does not contain. Do not change `occurrence.ts`.

## Android setup

`.github/workflows/ci.yml` uses `android-actions/setup-android@v3` with no `packages` input. v3 defaults to installing `tools`, which Google no longer serves (`Failed to find package 'tools'`, run 46127370668). v4's default is `platform-tools` only ([action README](https://github.com/android-actions/setup-android)).

Proposed workflow edit, and nothing else in that job:

```yaml
- uses: android-actions/setup-android@v3
  with:
    packages: platform-tools
- run: sdkmanager "platforms;android-35" "build-tools;35.0.0"
```

Keep ktlint, unit tests, api-contract, and assembleDebug. `platform-tools` is the supported replacement. `platforms;android-35` and `build-tools;35.0.0` are already explicit. Do not pass `tools`.

## Affected files

- `packages/domain/__tests__/reminder-occurrence.test.ts`
- `packages/domain/__tests__/reminder-schedule.test.ts`
- a new fixture next to those tests, citing tzdb-2026e
- the two web presentation tests named above
- `.github/workflows/ci.yml` Android setup inputs only

## Unaffected behaviour

No change to `occurrence.ts`, `constants.ts`, reminder routes, flags, or Prisma. Delivery stays off.

## Commands

`pnpm --filter @aicaa/domain test`, `pnpm --filter @aicaa/web test`, and the Android gradle tasks already in CI.

## Required jobs

Contracts, domain, web, android. All four must pass.

## Regression risks

A fixture copied wrong would hide a real one-hour scheduling error. Review the fixture against the tzdb quote, not against a green ICU. Presentation strings may change for November 2026 labels only.

## Merge prerequisites

0C containment is verified. This proposal is not merged to unprotected `main`. No production promotion. Separate authorization to implement.

## Reminder delivery still unverified (finding 2.2)

Do not enable delivery until these are checked: recurrence behaviour, relative-date interpretation, runtime timezone compatibility, existing persisted schedules, transition behaviour, presentation labels, scheduling versus display consistency, and notification timing. The seven failures do not prove the scheduler is correct.
