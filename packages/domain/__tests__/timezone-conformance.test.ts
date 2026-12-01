import { describe, expect, it } from 'vitest';
import { parseLocalDate, resolveLocalWallClock } from '../src/index.js';
import { TZDB_2026E_ROWS } from './tzdb-2026e.fixture.js';

describe('tzdb-2026e conformance fixtures', () => {
  it.each(TZDB_2026E_ROWS)('$id', (row) => {
    const resolution = resolveLocalWallClock({
      localDate: parseLocalDate(row.localDate),
      hour: row.hour,
      minute: row.minute,
      timeZone: row.zone,
    });

    expect(resolution.kind, row.reason).toBe(row.expectedKind);
    expect(resolution.instant, row.reason).toBe(row.expectedUtc);
    expect(resolution.resolvedLocalDate).toBe(row.expectedLocal.slice(0, 10));
    expect(resolution.resolvedHour).toBe(Number(row.expectedLocal.slice(11, 13)));
    expect(resolution.resolvedMinute).toBe(Number(row.expectedLocal.slice(14, 16)));
  });
});
