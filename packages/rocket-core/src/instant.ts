/**
 * Validated UTC instants. Comparisons use epoch milliseconds, never raw timestamp text.
 * Calendar fields are interpreted only as UTC. This module does not read a clock.
 */

const UTC_INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

export interface UtcInstant {
  readonly epochMilliseconds: number;
  readonly canonical: string;
}

export interface ParsedUtcInstant {
  readonly ok: true;
  readonly instant: UtcInstant;
}

export interface RejectedUtcInstant {
  readonly ok: false;
  readonly reason: 'invalid-utc-instant';
}

export type ParseUtcResult = ParsedUtcInstant | RejectedUtcInstant;

export function isUtcInstant(value: unknown): value is UtcInstant {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, 'epochMilliseconds') || !Object.hasOwn(record, 'canonical')) {
    return false;
  }
  const epochMilliseconds = record.epochMilliseconds;
  const canonical = record.canonical;
  if (typeof epochMilliseconds !== 'number' || typeof canonical !== 'string') return false;
  const formed = instantFromEpoch(epochMilliseconds);
  return (
    formed !== null &&
    formed.canonical === canonical &&
    formed.epochMilliseconds === epochMilliseconds
  );
}

export function parseUtcInstant(value: unknown): ParseUtcResult {
  if (typeof value !== 'string' || !UTC_INSTANT_PATTERN.test(value)) {
    return { ok: false, reason: 'invalid-utc-instant' };
  }
  const match = UTC_INSTANT_PATTERN.exec(value);
  if (match === null) return { ok: false, reason: 'invalid-utc-instant' };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fraction = match[7];
  const millisecond = fraction === undefined ? 0 : Number(fraction.padEnd(3, '0'));
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    millisecond > 999
  ) {
    return { ok: false, reason: 'invalid-utc-instant' };
  }
  const epochMilliseconds = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  const formed = instantFromEpoch(epochMilliseconds);
  if (formed === null) return { ok: false, reason: 'invalid-utc-instant' };
  const probe = new Date(epochMilliseconds);
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day ||
    probe.getUTCHours() !== hour ||
    probe.getUTCMinutes() !== minute ||
    probe.getUTCSeconds() !== second ||
    probe.getUTCMilliseconds() !== millisecond
  ) {
    return { ok: false, reason: 'invalid-utc-instant' };
  }
  return { ok: true, instant: formed };
}

export function addUtcMilliseconds(instant: UtcInstant, deltaMilliseconds: number): ParseUtcResult {
  if (!isUtcInstant(instant) || !Number.isSafeInteger(deltaMilliseconds)) {
    return { ok: false, reason: 'invalid-utc-instant' };
  }
  const sum = instant.epochMilliseconds + deltaMilliseconds;
  const formed = instantFromEpoch(sum);
  if (formed === null) return { ok: false, reason: 'invalid-utc-instant' };
  return { ok: true, instant: formed };
}

export function compareUtcInstants(left: UtcInstant, right: UtcInstant): -1 | 0 | 1 {
  if (left.epochMilliseconds < right.epochMilliseconds) return -1;
  if (left.epochMilliseconds > right.epochMilliseconds) return 1;
  return 0;
}

/** A proposal is expired when the supplied now is at or after its expiry. */
export function isExpired(now: UtcInstant, expiry: UtcInstant): boolean {
  return compareUtcInstants(now, expiry) >= 0;
}

function instantFromEpoch(epochMilliseconds: number): UtcInstant | null {
  if (!Number.isSafeInteger(epochMilliseconds)) return null;
  const probe = new Date(epochMilliseconds);
  if (Number.isNaN(probe.getTime())) return null;
  return {
    epochMilliseconds,
    canonical: probe.toISOString(),
  };
}
