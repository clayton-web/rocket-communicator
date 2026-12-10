import { createHash } from 'node:crypto';
import { addressProblem, isLocalName, normalizeIp, type AddressPolicy } from './destinations.js';
import { prohibitedSource } from './prohibited-sources.js';

/**
 * Shared request classifier for the gate and the egress bridge.
 * The consequential-action writer should import `@aicaa/s2-action/classify`
 * instead of keeping a second copy of the token and prohibited-source rules.
 */
export const TOKEN_QUERY_KEYS = [
  'access-token',
  'access_token',
  'api-key',
  'api_key',
  'x-api-key',
  'x_api_key',
  'auth_token',
  'auth-token',
  'sig',
  'code',
  'token',
  'refresh_token',
  'id_token',
  'apikey',
  'secret',
  'password',
  'passwd',
  'credential',
  'jwt',
  'session',
] as const;

const TOKEN_KEYS = new Set<string>(TOKEN_QUERY_KEYS.map((name) => name.replace(/-/g, '_')));

/** `code` and `sig` stay exact so `zip_code` is a field, matching the owner writer. */
const PREFIXED_TOKEN_KEYS = [...TOKEN_KEYS].filter((name) => name !== 'code' && name !== 'sig');

const SIDE_EFFECT_TOKENS = new Set([
  'unsubscribe',
  'unsub',
  'confirm',
  'confirmation',
  'optout',
  'delete',
  'remove',
  'logout',
  'signout',
  'verify',
  'activate',
  'rsvp',
  'cancel',
  'add',
  'vote',
]);

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type RequestInitiator =
  'navigation' | 'form' | 'link' | 'email' | 'service-worker' | 'unknown';

export type RequestEffect = 'read_only' | 'consequential' | 'ambiguous' | 'prohibited' | 'refused';

export interface Classification {
  readonly effect: RequestEffect;
  readonly reason: string;
  readonly forwardable: boolean;
  readonly source?: string;
}

export function classifyRequest(input: {
  readonly method: string;
  readonly url: string;
  readonly initiator?: RequestInitiator;
  readonly approved?: boolean;
  readonly fromServiceWorker?: boolean;
  readonly resolvedIp?: string | null;
  readonly policy?: AddressPolicy;
}): Classification {
  const approved = input.approved === true;
  const initiator = input.initiator;
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return refuse('ambiguous', 'ambiguous');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return refuse('refused', 'userinfo');
  }
  if (parsed.protocol !== 'https:') {
    return refuse('refused', 'not-https');
  }
  if (input.fromServiceWorker || initiator === 'service-worker') {
    return refuse('refused', 'service-worker');
  }
  const host = parsed.hostname;
  const source = prohibitedSource(host);
  if (source) return refuse('prohibited', 'prohibited', source.id);
  const literal = normalizeIp(host);
  const ipProblem = literal ? addressProblem(literal.ip, input.policy) : null;
  if (ipProblem) return refuse('refused', ipProblem);
  if (isLocalName(host)) return refuse('refused', 'private-destination');
  if (input.resolvedIp) {
    const resolvedProblem = addressProblem(input.resolvedIp, input.policy);
    if (resolvedProblem === 'prohibited-ip') {
      return refuse('prohibited', 'prohibited-ip');
    }
    if (resolvedProblem) return refuse('refused', resolvedProblem);
  }
  const token = hasToken(parsed);
  if (token) return consequential('token-url', approved);
  const sideEffect = sideEffectReason(parsed);
  if (sideEffect) return consequential(sideEffect, approved);
  if (initiator === 'form') {
    return consequential(input.method.toUpperCase() === 'GET' ? 'get-form' : 'method', approved);
  }
  if (initiator === 'email') return consequential('email-origin', approved);
  const method = input.method.toUpperCase();
  if ((initiator === undefined || initiator === 'unknown') && !UNSAFE_METHODS.has(method)) {
    return refuse('refused', 'unknown-initiator');
  }
  if (UNSAFE_METHODS.has(method)) return consequential('method', approved);
  if (SAFE_METHODS.has(method)) {
    return { effect: 'read_only', reason: 'read-only', forwardable: true };
  }
  return refuse('ambiguous', 'ambiguous');
}

/** 307 and 308 keep the method. Other redirects become GET. */
export function methodAfterRedirect(status: number, method: string): string {
  if (status === 307 || status === 308) return method.toUpperCase();
  return 'GET';
}

/**
 * Page-supplied x-s2-* headers are not an initiator. The trusted driver passes
 * the initiator out of band. Anything read from the request is unknown.
 */
export function initiatorFromHeaders(_headers: {
  get(name: string): string | undefined;
}): RequestInitiator {
  return 'unknown';
}

/** Host and digest only. The raw URL, query, and fragment are not logged. */
export function redactedUrl(url: string): { host: string; urlSha256: string } {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  return { host, urlSha256: createHash('sha256').update(url).digest('hex') };
}

const REDACTED = '[redacted]';

/**
 * One scrubber for logs, errors, stop files, and other diagnostic text.
 * Credential names come from isCredentialParam. Authorization, Cookie, and
 * signature values are removed.
 */
export function redactDiagnostic(text: string): string {
  const withoutHeaders = text
    .replace(/(authorization\s*[:=]\s*)([^\r\n]+)/gi, `$1${REDACTED}`)
    .replace(/(cookie\s*[:=]\s*)([^\r\n]+)/gi, `$1${REDACTED}`);
  const withoutUrls = withoutHeaders.replace(/https?:\/\/[^\s'")]+/gi, (url) => redactUrlText(url));
  return withoutUrls.replace(
    /(^|[&;?#\s])([^=&\s;#]+)=([^&\s#]+)/g,
    (full, prefix: string, name: string, value: string) =>
      isCredentialParam(name) ? `${prefix}${name}=${REDACTED}` : full,
  );
}

function redactUrlText(raw: string): string {
  try {
    const url = new URL(raw);
    const search = scrubPairList(url.search);
    const hash = scrubPairList(url.hash);
    url.search = search.startsWith('?') || search === '' ? search : `?${search}`;
    url.hash = hash.startsWith('#') || hash === '' ? hash : `#${hash}`;
    return url.toString();
  } catch {
    return REDACTED;
  }
}

function scrubPairList(raw: string): string {
  if (raw === '' || raw === '?' || raw === '#') return raw;
  const prefix = raw.startsWith('#') ? '#' : raw.startsWith('?') ? '?' : '';
  const separator = raw.includes(';') && !raw.includes('&') ? ';' : '&';
  return (
    prefix +
    rawPairs(raw)
      .map((pair) =>
        isCredentialParam(pair.name) ? `${pair.name}=${REDACTED}` : `${pair.name}=${pair.value}`,
      )
      .join(separator)
  );
}

export function serviceWorkerRequest(headers: { get(name: string): string | undefined }): boolean {
  return headers.get('service-worker') !== undefined;
}

/** Decode before lowercasing. A superset of the owner writer's credential names. */
export function isCredentialParam(name: string): boolean {
  const normalized = normalizeCredentialName(name);
  if (normalized === 'zip_code') return false;
  if (TOKEN_KEYS.has(normalized) || normalized === 'key' || normalized === 'signature') return true;
  if (normalized.endsWith('_signature') || normalized.endsWith('_code')) return true;
  const stripped = normalized.replace(/^(?:x_)+/, '');
  if (stripped !== normalized && (TOKEN_KEYS.has(stripped) || stripped === 'signature'))
    return true;
  return PREFIXED_TOKEN_KEYS.some((base) => normalized.endsWith(`_${base}`));
}

function normalizeCredentialName(name: string): string {
  let text = stripBrackets(decodeRepeated(name.trim()));
  text = text.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  text = text.toLowerCase().replace(/-/g, '_');
  return stripBrackets(text);
}

function stripBrackets(value: string): string {
  return value.replace(/(?:%5b%5d|\[\])+$/i, '');
}

function decodeRepeated(value: string): string {
  let current = value;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) return current;
      current = next;
    } catch {
      return current;
    }
  }
  return current;
}

function hasToken(url: URL): boolean {
  for (const pair of [
    ...rawPairs(url.search),
    ...rawPairs(url.hash),
    ...pathParams(url.pathname),
  ]) {
    if (pair.name !== '' && isCredentialParam(pair.name)) return true;
  }
  return false;
}

function sideEffectReason(url: URL): string | null {
  for (const segment of url.pathname.split('/')) {
    if (segment === '') continue;
    const effect = effectOfTokens(pathTokens(segment));
    if (effect) return effect;
  }
  for (const pair of [
    ...rawPairs(url.search),
    ...rawPairs(url.hash),
    ...pathParams(url.pathname),
  ]) {
    const fromName = effectOfTokens(pathTokens(pair.name));
    if (fromName) return fromName;
    const fromValue = effectOfTokens(pathTokens(pair.value));
    if (fromValue) return fromValue;
  }
  return null;
}

function pathTokens(segment: string): string[] {
  let text = decodeRepeated(segment);
  const semi = text.indexOf(';');
  if (semi >= 0) text = text.slice(0, semi);
  text = text.replace(/\.[a-z0-9]{1,8}$/i, '');
  text = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return text
    .toLowerCase()
    .split(/[-_.\s]+/)
    .filter((token) => token !== '');
}

function effectOfTokens(tokens: readonly string[]): string | null {
  if (tokens.length === 0) return null;
  const collapsed = tokens.join('');
  if (
    tokens.includes('unsubscribe') ||
    tokens.includes('unsub') ||
    collapsed === 'unsubscribe' ||
    collapsed === 'unsub'
  ) {
    return 'unsubscribe';
  }
  if (
    tokens.includes('confirm') ||
    tokens.includes('confirmation') ||
    collapsed === 'confirm' ||
    collapsed === 'confirmation'
  ) {
    return 'confirm';
  }
  if (tokens.some((token) => SIDE_EFFECT_TOKENS.has(token)) || SIDE_EFFECT_TOKENS.has(collapsed)) {
    return 'side-effect-get';
  }
  return null;
}

function pathParams(pathname: string): Array<{ name: string; value: string }> {
  const pairs: Array<{ name: string; value: string }> = [];
  for (const segment of pathname.split('/')) {
    const decoded = decodeRepeated(segment);
    const semi = decoded.indexOf(';');
    if (semi >= 0) pairs.push(...rawPairs(decoded.slice(semi + 1)));
  }
  return pairs;
}

function rawPairs(raw: string): Array<{ name: string; value: string }> {
  const text = raw.replace(/^[?#]/, '');
  if (text === '') return [];
  return text.split(/[&;]/).map((part) => {
    const eq = part.indexOf('=');
    if (eq < 0) return { name: part, value: '' };
    return { name: part.slice(0, eq), value: part.slice(eq + 1) };
  });
}

function consequential(reason: string, approved: boolean): Classification {
  return { effect: 'consequential', reason, forwardable: approved };
}

function refuse(
  effect: 'ambiguous' | 'prohibited' | 'refused',
  reason: string,
  source?: string,
): Classification {
  return { effect, reason, forwardable: false, ...(source ? { source } : {}) };
}
