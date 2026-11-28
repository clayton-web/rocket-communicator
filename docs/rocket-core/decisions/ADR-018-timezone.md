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

ICU 78.3 on this machine, and the CI Node runtime that failed the same assertions, report Vancouver as UTC−7 on 1 November 2026 and 15 January 2027, after a spring-forward on 8 March 2026. Treat that as supplied evidence. It is not an independent finding that British Columbia abolished the autumn return to standard time until it is checked against a provincial source and the matching IANA release. This pass did not retrieve those authoritative publications.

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

Master document §§6, 19, 21, 32, 35. Audit: [REMINDER-TIMEZONE-AUDIT.md](../audits/REMINDER-TIMEZONE-AUDIT.md).
