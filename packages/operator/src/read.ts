const PIXEL = 100_000;
const TEXT_MAX = 2_000;
const URL_MAX = 2_048;

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function allowedKeys(value: Record<string, unknown>, permitted: readonly string[]): boolean {
  return Object.keys(value).every((key) => permitted.includes(key));
}

export function hasKeys(value: Record<string, unknown>, required: readonly string[]): boolean {
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

export function readInt(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    return null;
  }
  return value;
}

export function readPixel(value: unknown): number | null {
  return readInt(value, 0, PIXEL);
}

export function readNormalized(value: unknown): number | null {
  return readInt(value, 0, 999);
}

export function readDelta(value: unknown): number | null {
  return readInt(value, -PIXEL, PIXEL);
}

export function readText(value: unknown, max = TEXT_MAX): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) return null;
  return value;
}

export function readUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > URL_MAX) return null;
  if (/[\s\r\n]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username !== '' || url.password !== '') return null;
  } catch {
    return null;
  }
  return value;
}

export function readKeyName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32) return null;
  if (/[\r\n]/.test(value)) return null;
  return value;
}

export function splitChord(value: string): readonly string[] | null {
  const parts = value.split('+').map((part) => part.trim());
  if (parts.length === 0 || parts.length > 8) return null;
  const keys: string[] = [];
  for (const part of parts) {
    const key = readKeyName(part);
    if (!key) return null;
    keys.push(key);
  }
  return keys;
}

export function point(
  x: number,
  y: number,
  space: 'pixels' | 'normalized-1000',
): {
  readonly kind: 'point';
  readonly x: number;
  readonly y: number;
  readonly space: 'pixels' | 'normalized-1000';
} {
  return { kind: 'point', x, y, space };
}

export function deltas(direction: unknown, amount: number): { dx: number; dy: number } | null {
  if (direction === 'up') return { dx: 0, dy: -amount };
  if (direction === 'down') return { dx: 0, dy: amount };
  if (direction === 'left') return { dx: -amount, dy: 0 };
  if (direction === 'right') return { dx: amount, dy: 0 };
  return null;
}

export interface UsageRead {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reportedCost: string | null;
}

const COST_KEYS = ['cost', 'cost_usd', 'total_cost'] as const;

function costString(value: unknown): string | null {
  if (value === 0 || value === '0') return '0';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.length > 0 && value.length <= 32) return value;
  return null;
}

/**
 * Token counts from a usage object. Unknown keys and a mismatched total fail closed.
 * A present cost field is returned as a string. Only the exact value 0 becomes "0".
 */
export function readUsage(
  value: unknown,
  inputKey: string,
  outputKey: string,
  totalKey: string | null,
  permitted: readonly string[],
): UsageRead | null {
  if (!isRecord(value)) return null;
  if (!allowedKeys(value, permitted)) return null;
  const inputTokens = readInt(value[inputKey], 0, 10_000_000);
  const outputTokens = readInt(value[outputKey], 0, 10_000_000);
  if (inputTokens === null || outputTokens === null) return null;
  if (totalKey && value[totalKey] !== undefined) {
    const total = readInt(value[totalKey], 0, 20_000_000);
    if (total === null || total !== inputTokens + outputTokens) return null;
  }
  let reportedCost: string | null = null;
  for (const key of COST_KEYS) {
    if (value[key] === undefined) continue;
    const cost = costString(value[key]);
    if (cost === null) return null;
    if (reportedCost !== null && reportedCost !== cost) return null;
    reportedCost = cost;
  }
  return { inputTokens, outputTokens, reportedCost };
}
