# ADR-018 — Configurable IANA timezone scheduling

| Field    | Value                                                                                      |
| -------- | ------------------------------------------------------------------------------------------ |
| Date     | 2026-11-28                                                                                 |
| Status   | Modified — Phase 0 basis (D5)                                                              |
| Approval | Option A approved with additional requirements. Not a test or production behaviour change. |

## Ruling

Use IANA identifiers. `America/Vancouver` is the default for the current organization or user. It is not the only zone the platform may store. Do not hard-code PST, PDT, UTC−7, or UTC−8 as the implementation.

Store absolute execution timestamps in UTC. Keep the IANA zone and the local wall-clock intent for recurring and other wall-clock schedules, so 09:00 stays 09:00 local when the offset changes. Interpret "tomorrow" in the user or workflow zone, not the server zone.

Tests have two layers: behavioural tests that do not bake a specific offset, and conformance fixtures for known transitions checked against authoritative rules. Expectations must not all be derived from the same library the implementation uses.

The comment cites the B.C. government notice that the 8 March 2026 spring-forward is the last clock change. Provincial policy, the IANA file, and installed ICU are three different layers.

## Authoritative sources

Policy, both B.C. government publications:

- "Adopting permanent daylight saving time", 2 March 2026, release 2026AG0013-000209. https://news.gov.bc.ca/releases/2026AG0013-000209 and archive https://archive.news.gov.bc.ca/releases/news_releases_2024-2028/2026AG0013-000209.htm . March 8, 2026 was the final seasonal clock change for affected Pacific-time communities. The 1 November 2026 rollback was eliminated. Pacific time remains UTC−7 year-round. Existing mountain-time arrangements in parts of B.C. are unaffected.
- "No falling back with B.C.'s new time zone code, Pacific Time: PCT", 17 September 2026, release 2026CITZ0009-001073. https://news.gov.bc.ca/releases/2026CITZ0009-001073 . Pacific Time is the year-round designation. PCT is the official abbreviation. PST and PDT described the previous seasonal arrangement.

IANA technical reference, read in this workspace from `https://data.iana.org/time-zones/tzdb-2026e/northamerica`, release identifier tzdb-2026e, file `northamerica`, Zone `America/Vancouver`: standard offset `-8:00` with Canada rules until `2026 Mar 9`; a temporary hack keeps format `PDT` until `2026 Nov 1 2:00`; then `-7:00` with rules `-` (no DST). The file's comment quotes release 2026AG0013-000209.

## Five layers

| Layer                         | What it decides                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Provincial policy             | UTC−7 year-round after the March 2026 change; abbreviation PCT                                                                  |
| IANA technical implementation | tzdb-2026e models that offset; the November line is a CLDR workaround, not a fall back to UTC−8                                 |
| Installed runtime             | ICU 78.3 on this machine matches the −07:00 offset. A runtime can lag the policy                                                |
| Application scheduling        | IANA id `America/Vancouver`, local 09:00, stored per schedule. Not a fixed offset                                               |
| Presentation                  | `Intl` short names. PST/PDT are not permanent labels. PCT is the government abbreviation. Do not assume every runtime emits PCT |

Presentation note only: a future display may say Pacific Time or PCT. This document does not change application presentation code. If the UI still shows PST or PDT, that is a separate presentation issue.

## Disposition

The policy question is resolved for the CI repair. Production runtime compatibility and notification-delivery readiness stay open. No delivery is authorized.

Runtime matrix to fill in Phase 0D, by behavioural probes where a version string is missing:

| Runtime         | What to record                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| Local Node      | This machine: Node v22.23.4, ICU 78.3. 2026-11-01 09:00 Vancouver resolved as 16:00 UTC                 |
| CI Node         | Same failure on runs 46126763144 and 46127370668. ICU version string was not printed in the log         |
| Vercel Node/ICU | Not probed. Requires a read-only or staging probe later, not a production write                         |
| PostgreSQL      | `timestamptz` stores UTC. Not probed for `America/Vancouver` on 2026-11-01                              |
| Android         | Not probed. `java.time` zone data can differ from Node ICU                                              |
| Libraries       | Domain code uses `Intl` only. No moment/luxon/date-fns-tz dependency in `packages/domain/src/reminders` |

A guard should fail when a probe date does not match the conformance fixture for that runtime. It should not require identical version strings.

Scheduling behaviour changes, if the audit finds a defect, are a separate proposal. Phase 0D may correct obsolete test expectations only after the authoritative rule is identified. It must not silently change production send times.

## Presentation label, accepted temporarily

Non-blocking. `formatOwnerDateTime` in `apps/web/lib/presentation/datetime.ts` formats with `Intl.DateTimeFormat` and `timeZoneName: 'short'`. Runtime observed: Node v22.23.4, ICU 78.3. Example: `2026-11-01T09:30:00.000Z` displays “Nov 1, 2026, 2:30 a.m. PDT”. Correct local time is 02:30. Correct offset is UTC−7. The provincial abbreviation is PCT, release 2026CITZ0009-001073. A later change may show PCT or “Pacific Time”, a numeric offset, a generic localized name, or newer runtime data, without relabelling historical PST/PDT instants and without breaking other zones. `datetime.ts` is not changed under the CI authorization. Scheduling tests do not require the runtime to emit PCT.

Master document §§6, 19, 21, 32, 35. Audit: [REMINDER-TIMEZONE-AUDIT.md](../audits/REMINDER-TIMEZONE-AUDIT.md). The operational note is also in [PHASE0C-DEPLOYMENT-CONTAINMENT.md](../PHASE0C-DEPLOYMENT-CONTAINMENT.md).
