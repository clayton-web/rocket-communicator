/**
 * Dated conformance rows. Expected instants are written from the tzdb text below.
 * They are not produced by Intl or by resolveLocalWallClock.
 *
 * Source release: tzdb-2026e
 * https://data.iana.org/time-zones/tzdb-2026e/northamerica
 * Zone America/Vancouver, lines 2195–2201:
 *   -8:12:28 -    LMT  1884
 *   -8:00    Vanc P%sT 1987
 *   -8:00    Canada P%sT 2026 Mar 9
 *   -8:00    Canada PDT   2026 Nov 1 2:00   (temporary hack)
 *   -7:00    -    MST
 *
 * https://data.iana.org/time-zones/tzdb-2026e/europe
 * Zone Europe/London, after 1996: `0:00 EU GMT/BST`
 * Rule EU from 1981: Mar lastSun 1:00u +1:00; from 1996: Oct lastSun 1:00u 0.
 */

export type ConformanceKind = 'exact' | 'skipped_forward' | 'repeated_earliest';

export type ConformanceRow = {
  id: string;
  sourceRelease: 'tzdb-2026e';
  sourceFile: 'northamerica' | 'europe';
  zone: 'America/Vancouver' | 'Europe/London';
  rule: string;
  localDate: string;
  hour: number;
  minute: number;
  expectedLocal: string;
  expectedUtc: string;
  expectedOffset: string;
  expectedKind: ConformanceKind;
  reason: string;
};

export const TZDB_2026E_ROWS: readonly ConformanceRow[] = [
  {
    id: 'vancouver-winter-before-2026-change',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'northamerica',
    zone: 'America/Vancouver',
    rule: '-8:00 Canada P%sT until 2026 Mar 9',
    localDate: '2026-01-15',
    hour: 9,
    minute: 0,
    expectedLocal: '2026-01-15 09:00',
    expectedUtc: '2026-01-15T17:00:00.000Z',
    expectedOffset: '-08:00',
    expectedKind: 'exact',
    reason: 'Winter before the last seasonal change. Standard offset UTC−8.',
  },
  {
    id: 'vancouver-day-before-spring-2026',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'northamerica',
    zone: 'America/Vancouver',
    rule: '-8:00 Canada P%sT until 2026 Mar 9',
    localDate: '2026-03-07',
    hour: 9,
    minute: 0,
    expectedLocal: '2026-03-07 09:00',
    expectedUtc: '2026-03-07T17:00:00.000Z',
    expectedOffset: '-08:00',
    expectedKind: 'exact',
    reason: 'The day before the 8 March 2026 spring-forward is still UTC−8.',
  },
  {
    id: 'vancouver-spring-2026',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'northamerica',
    zone: 'America/Vancouver',
    rule: '-8:00 Canada P%sT until 2026 Mar 9',
    localDate: '2026-03-08',
    hour: 9,
    minute: 0,
    expectedLocal: '2026-03-08 09:00',
    expectedUtc: '2026-03-08T16:00:00.000Z',
    expectedOffset: '-07:00',
    expectedKind: 'exact',
    reason: 'After the spring-forward, 09:00 is UTC−7. 02:00 that morning is the skipped hour.',
  },
  {
    id: 'vancouver-november-2026-no-rollback',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'northamerica',
    zone: 'America/Vancouver',
    rule: '-7:00 - MST after 2026 Nov 1 2:00',
    localDate: '2026-11-01',
    hour: 9,
    minute: 0,
    expectedLocal: '2026-11-01 09:00',
    expectedUtc: '2026-11-01T16:00:00.000Z',
    expectedOffset: '-07:00',
    expectedKind: 'exact',
    reason:
      'The November line does not return to UTC−8. 09:00 local is 16:00 UTC. No repeated hour.',
  },
  {
    id: 'vancouver-future-recurrence',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'northamerica',
    zone: 'America/Vancouver',
    rule: '-7:00 - MST',
    localDate: '2027-01-15',
    hour: 9,
    minute: 0,
    expectedLocal: '2027-01-15 09:00',
    expectedUtc: '2027-01-15T16:00:00.000Z',
    expectedOffset: '-07:00',
    expectedKind: 'exact',
    reason: 'A later recurrence stays on the permanent UTC−7 rule.',
  },
  {
    id: 'london-skipped-hour',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'europe',
    zone: 'Europe/London',
    rule: 'EU: Mar lastSun 1:00u +1:00',
    localDate: '2026-03-29',
    hour: 1,
    minute: 0,
    expectedLocal: '2026-03-29 02:00',
    expectedUtc: '2026-03-29T01:00:00.000Z',
    expectedOffset: '+01:00',
    expectedKind: 'skipped_forward',
    reason:
      'Last Sunday of March 2026. 01:00 local does not exist. The first valid instant is 02:00 BST, 01:00 UTC.',
  },
  {
    id: 'london-repeated-hour',
    sourceRelease: 'tzdb-2026e',
    sourceFile: 'europe',
    zone: 'Europe/London',
    rule: 'EU: Oct lastSun 1:00u 0',
    localDate: '2026-10-25',
    hour: 1,
    minute: 0,
    expectedLocal: '2026-10-25 01:00',
    expectedUtc: '2026-10-25T00:00:00.000Z',
    expectedOffset: '+01:00',
    expectedKind: 'repeated_earliest',
    reason:
      'Last Sunday of October 2026. 01:00 occurs twice. The earlier instant is 01:00 BST, 00:00 UTC.',
  },
];
