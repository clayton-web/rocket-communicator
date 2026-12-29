/**
 * Deterministic contact-intelligence normalizers.
 * Pure string functions: no I/O, no clock, no identity merge.
 */

const STREET_SUFFIXES: Readonly<Record<string, string>> = {
  street: 'st',
  st: 'st',
  avenue: 'ave',
  ave: 'ave',
  av: 'ave',
  boulevard: 'blvd',
  blvd: 'blvd',
  road: 'rd',
  rd: 'rd',
  drive: 'dr',
  dr: 'dr',
  place: 'pl',
  pl: 'pl',
  court: 'ct',
  ct: 'ct',
  lane: 'ln',
  ln: 'ln',
  way: 'way',
  crescent: 'cres',
  cres: 'cres',
  terrace: 'terr',
  terr: 'terr',
  circle: 'cir',
  cir: 'cir',
  highway: 'hwy',
  hwy: 'hwy',
  parkway: 'pkwy',
  pkwy: 'pkwy',
  square: 'sq',
  sq: 'sq',
  trail: 'trl',
  trl: 'trl',
  gate: 'gate',
};

const UNIT_WORDS = new Set(['unit', 'suite', 'ste', 'apt', 'apartment', '#']);

export function collapseWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function normalizePersonName(value: string): string {
  return collapseWhitespace(value)
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeEmail(value: string): string | null {
  const trimmed = collapseWhitespace(value).toLowerCase();
  if (trimmed.length === 0 || trimmed.length > 320) return null;
  const at = trimmed.indexOf('@');
  if (at <= 0 || at !== trimmed.lastIndexOf('@') || at === trimmed.length - 1) return null;
  if (trimmed.includes(' ')) return null;
  return trimmed;
}

export interface NormalizedPhone {
  readonly digits: string;
  readonly tenDigit: string | null;
  readonly e164: string | null;
}

/**
 * NANP-first phone normalization. Ten-digit numbers become +1 E.164.
 * Other lengths keep digits only so matching stays deterministic.
 */
export function normalizePhone(value: string): NormalizedPhone | null {
  const digits = value.replace(/\D+/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  if (digits.length === 10) {
    return { digits, tenDigit: digits, e164: `+1${digits}` };
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    const tenDigit = digits.slice(1);
    return { digits, tenDigit, e164: `+${digits}` };
  }
  return { digits, tenDigit: null, e164: digits.startsWith('+') ? value.trim() : `+${digits}` };
}

export function phonesMatch(left: string, right: string): boolean {
  const a = normalizePhone(left);
  const b = normalizePhone(right);
  if (!a || !b) return false;
  if (a.e164 && b.e164 && a.e164 === b.e164) return true;
  if (a.tenDigit && b.tenDigit && a.tenDigit === b.tenDigit) return true;
  return a.digits === b.digits;
}

export function normalizeUnitKey(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = collapseWhitespace(value)
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/^(unit|suite|ste|apt|apartment)\s+/i, '');
  if (trimmed.length === 0) return null;
  return trimmed.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export interface NormalizedAddress {
  readonly unitKey: string | null;
  readonly civicNumber: string | null;
  readonly streetName: string | null;
  readonly streetSuffix: string | null;
  readonly city: string | null;
  readonly addressNormalized: string;
  readonly canonicalKey: string;
}

function tokenizeAddress(value: string): string[] {
  return collapseWhitespace(value)
    .toLowerCase()
    .replace(/[#]/g, ' # ')
    .replace(/[,]/g, ' ')
    .split(' ')
    .map((token) => token.replace(/[^a-z0-9#-]/g, ''))
    .filter((token) => token.length > 0);
}

function suffixOf(token: string): string | null {
  return STREET_SUFFIXES[token] ?? null;
}

/**
 * Normalize a civic address and optional unit into a stable lookup key.
 * Does not invent a city, unit, or management status.
 */
export function normalizePropertyAddress(
  value: string,
  unitHint?: string | null,
): NormalizedAddress | null {
  const tokens = tokenizeAddress(value);
  if (tokens.length === 0) return null;

  let unitKey = normalizeUnitKey(unitHint ?? null);
  let index = 0;

  const first = tokens[0];
  if (first && /^\d+[a-z]?-\d+/.test(first)) {
    const [unitPart, civicPart] = first.split('-');
    if (unitPart && civicPart && unitKey === null) {
      unitKey = normalizeUnitKey(unitPart);
    }
    tokens[0] = civicPart ?? first;
  }

  if (tokens[index] && UNIT_WORDS.has(tokens[index] ?? '')) {
    index += 1;
    if (tokens[index] && unitKey === null) {
      unitKey = normalizeUnitKey(tokens[index]);
      index += 1;
    }
  } else if (tokens[index] === '#') {
    index += 1;
    if (tokens[index] && unitKey === null) {
      unitKey = normalizeUnitKey(tokens[index]);
      index += 1;
    }
  }

  let civicNumber: string | null = null;
  if (tokens[index] && /^\d+[a-z]?$/.test(tokens[index] ?? '')) {
    civicNumber = tokens[index] ?? null;
    index += 1;
  }

  const streetTokens: string[] = [];
  let streetSuffix: string | null = null;
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    const suffix = suffixOf(token);
    if (suffix && streetTokens.length > 0) {
      streetSuffix = suffix;
      index += 1;
      break;
    }
    if (token === 'bc' || token === 'canada' || /^[a-z]\d[a-z]\d[a-z]\d$/.test(token)) {
      break;
    }
    streetTokens.push(token);
    index += 1;
  }

  const cityTokens: string[] = [];
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    if (token === 'bc' || token === 'canada' || /^[a-z]\d[a-z]\d[a-z]\d$/.test(token)) {
      index += 1;
      continue;
    }
    cityTokens.push(token);
    index += 1;
  }

  const streetName = streetTokens.length > 0 ? streetTokens.join(' ') : null;
  if (!civicNumber) return null;

  const city = cityTokens.length > 0 ? cityTokens.join(' ') : null;
  const canonicalKey = [unitKey, civicNumber, streetName?.replace(/\s+/g, '-'), streetSuffix]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('-');
  if (canonicalKey.length === 0) return null;

  const addressNormalized = [unitKey, civicNumber, streetName, streetSuffix, city]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ');

  return {
    unitKey,
    civicNumber,
    streetName,
    streetSuffix,
    city,
    addressNormalized,
    canonicalKey,
  };
}

export function addressKeysMatch(left: string, right: string): boolean {
  const a = normalizePropertyAddress(left);
  const b = normalizePropertyAddress(right);
  if (!a || !b) return false;
  if (a.canonicalKey === b.canonicalKey) return true;
  if (a.unitKey && b.unitKey && a.unitKey !== b.unitKey) return false;
  return (
    a.civicNumber !== null &&
    a.civicNumber === b.civicNumber &&
    a.streetName !== null &&
    a.streetName === b.streetName
  );
}
