# Reminder and scheduling timezone audit

Read-only. No code was changed. Commit reviewed: communicator `7f6bf2f` (same tree for these files as PR head, which does not modify them).

## What the code does

| Check                                 | Finding                                                                                                                                                                                              | Where                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Hard-coded PST or PDT in domain logic | Not found in `packages/domain/src/reminders`. Abbreviations appear in web presentation tests and comments                                                                                            | `packages/domain/src/reminders/`                                |
| Fixed UTC offset as the schedule rule | Not found. Resolution uses `Intl.DateTimeFormat` with an IANA zone (`occurrence.ts`)                                                                                                                 | `packages/domain/src/reminders/occurrence.ts`                   |
| Server-local timezone                 | Not used for occurrence math. `Date.UTC` in `addLocalDays` is Gregorian calendar arithmetic because UTC has no transitions. The comment states that                                                  | `packages/domain/src/reminders/local-date.ts`                   |
| Single global zone constant           | `REMINDER_SCHEDULING_TIME_ZONE = 'America/Vancouver'` is the default. The comment says it is product law, not configuration, and must not be an environment variable                                 | `packages/domain/src/reminders/constants.ts`                    |
| Per-schedule zone snapshot            | `TaskReminderSchedule.schedulingTimeZone` is persisted so a later constant change does not reinterpret an existing generation                                                                        | `packages/db/prisma/schema.prisma` model `TaskReminderSchedule` |
| Wall-clock hour                       | `REMINDER_LOCAL_HOUR = 9` and minute `0`. Not an offset                                                                                                                                              | `constants.ts`                                                  |
| Relative dates                        | Overdue selection uses local calendar dates in the schedule zone (`schedule-policy.ts`). "Tomorrow" for a new Core follow-up is not implemented. The existing engine does not parse natural language | `schedule-policy.ts`                                            |
| Recurrence                            | The engine is not a general RRULE engine. It is one advance occurrence and then overdue mornings at 09:00 local, capped at 14 successes                                                              | `docs/ARCHITECTURE.md` § Reminder and notification architecture |
| Date-only versus timestamp            | `dueLocalDate` is a `YYYY-MM-DD` string. Occurrence instants are resolved from that date plus 09:00 in the stored zone                                                                               | schema and `occurrence.ts`                                      |
| Clock read inside the domain          | No `Date.now()` in `packages/domain/src/reminders`                                                                                                                                                   | grep of that directory                                          |
| Display zone                          | `OWNER_DISPLAY_TIME_ZONE = 'America/Vancouver'` is separate on purpose so a display change cannot move sends                                                                                         | `apps/web/lib/presentation/datetime.ts`                         |

## Tests that will disagree with ICU 78.3

These expect a November 2026 fall back to PST (UTC−8). ICU 78.3 on this machine keeps Vancouver at UTC−7 that day, so 09:00 local is 16:00 UTC, and the repeated-hour PST label does not occur.

- `packages/domain/__tests__/reminder-occurrence.test.ts` (fall transition and repeated hour)
- `packages/domain/__tests__/reminder-schedule.test.ts` (1 November and 26 December 2026)
- `apps/web/__tests__/p1-4-presentation.test.ts` (1 November 2026 PDT then PST)
- `apps/web/__tests__/recipient-capability-page.test.tsx` (same November pair)

January 2026 expectations of PST were not the CI failure. March 2026 spring-forward expectations match ICU 78.3 (7 March UTC−8, 8 March UTC−7).

CI evidence: domain job on run 46127370668, commit `7ea7acf`. Web tests did not run because the domain job failed first.

## Existing rows

Any `TaskReminderSchedule` stored with `schedulingTimeZone = America/Vancouver` will follow the runtime zone data when an occurrence is resolved. If the runtime no longer falls back in November 2026, a 09:00 local occurrence on a winter date moves by one hour in UTC compared with the old tests. Delivery is documented off (`docs/DEPLOYMENT.md` § Current production state), so this does not by itself send mail. It is still a scheduling-behaviour question. Phase 0D must report it and must not change resolution code under the cover of fixing tests.

## Not found

No `PST`/`PDT` string used as a zone id in domain source. No `getTimezoneOffset` of the host. No fixed `+08:00` schedule constant.
