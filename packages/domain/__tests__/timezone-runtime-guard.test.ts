import { describe, expect, it } from 'vitest';
import { TZDB_2026E_ROWS, type ConformanceRow } from './tzdb-2026e.fixture.js';

/**
 * CI-level runtime check. It calls Intl directly and compares the result to the
 * tzdb-2026e fixture. It does not run at production startup and it does not
 * import the scheduler.
 */

function runtimeLabel(): string {
  const icu = process.versions.icu ?? 'not exposed';
  const tz = process.versions.tz ?? 'not exposed';
  return `Node ${process.version}, ICU ${icu}, tz ${tz}`;
}

function parts(
  instantIso: string,
  timeZone: string,
): { offset: string; local: string; raw: string } {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).formatToParts(new Date(instantIso));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    formatted.find((part) => part.type === type)?.value ?? '';
  const raw = value('timeZoneName');
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(raw);
  if (!match) {
    throw new Error(
      `${runtimeLabel()} returned offset label "${raw}" for ${instantIso} in ${timeZone}. ` +
        'The guard expected a GMT±HH:MM longOffset. Install tz data that matches tzdb-2026e, ' +
        'or review the fixture. Do not regenerate the fixture from this runtime.',
    );
  }
  const hours = match[2].padStart(2, '0');
  const minutes = (match[3] ?? '00').padStart(2, '0');
  return {
    offset: `${match[1]}${hours}:${minutes}`,
    local: `${value('year')}-${value('month')}-${value('day')} ${value('hour')}:${value('minute')}`,
    raw,
  };
}

function diagnose(
  row: ConformanceRow,
  actual: { offset: string; local: string; raw: string },
): string {
  return (
    `${row.id}: tzdb-2026e ${row.sourceFile} ${row.zone} ${row.rule} expects ` +
    `${row.expectedLocal} at ${row.expectedUtc} (${row.expectedOffset}). ` +
    `${runtimeLabel()} produced local ${actual.local}, offset ${actual.offset} (${actual.raw}). ` +
    `${row.reason} Update this runtime's tz data or review the fixture deliberately. ` +
    'Do not regenerate the expected UTC from Intl.'
  );
}

describe('CI runtime timezone guard', () => {
  it('records the runtime tz identity', () => {
    expect(runtimeLabel().length).toBeGreaterThan(0);
  });

  it.each(TZDB_2026E_ROWS)('matches tzdb-2026e for $id', (row) => {
    const actual = parts(row.expectedUtc, row.zone);
    expect(actual.offset, diagnose(row, actual)).toBe(row.expectedOffset);
    expect(actual.local, diagnose(row, actual)).toBe(row.expectedLocal);
  });
});
