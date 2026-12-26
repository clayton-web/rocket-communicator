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
  'sessionid',
  'session_id',
  'jsessionid',
  'sid',
  'otp',
  'bearer',
  'pwd',
  'password1',
  'auth_code',
  'authorization_code',
  'AWSAccessKeyId',
  'phpsessid',
  'auth',
  'csrf',
  'nonce',
  'authorization',
  'wpnonce',
  '_wpnonce',
] as const;

const TOKEN_KEYS = new Set<string>(TOKEN_QUERY_KEYS.map((name) => normalizeCredentialName(name)));

/** `code` and `sig` stay exact so `zip_code` and `postal_code` stay address fields. */
const PREFIXED_TOKEN_KEYS = [...TOKEN_KEYS].filter((name) => name !== 'code' && name !== 'sig');

const PLAIN_FIELDS = new Set(['zip_code', 'postal_code', 'country_code', 'sort_key']);

/**
 * Short words appear inside ordinary slugs (`add-ons-for-your-home`, `pay-rent-on-time`).
 * A short verb counts as the whole segment, or as a two-token action
 * (`book-now`, `pay-now`, `add-item`). A longer slug that merely starts with
 * one of these words stays read-only.
 */
const SHORT_SIDE_EFFECTS = new Set(['add', 'pay', 'vote', 'book', 'rsvp']);
const ACTION_TAILS = new Set(['now', 'item']);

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
  'approve',
  'accept',
  'subscribe',
  'pay',
  'checkout',
  'decline',
  'reject',
  'book',
  'register',
  'reset',
  'revoke',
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
  /**
   * Conversation page reads may open rental listing hosts. The S2 gate still
   * denies those hosts through the default prohibited-source check.
   */
  readonly ignoreProhibitedSources?: boolean;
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
  const source = input.ignoreProhibitedSources === true ? null : prohibitedSource(host);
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
/** Nested diagnostics past this are replaced whole. Deeper walks blow the stack. */
const MAX_STRUCTURE_DEPTH = 32;
/** Longer diagnostics are replaced whole so a scan cannot run away. */
const MAX_EMBEDDED_SCAN = 256 * 1024;
const MAX_KEY_LEN = 64;

/**
 * One scrubber for logs, errors, stop files, and other diagnostic text.
 * Credential names come from isCredentialParam. Authorization, Cookie, and
 * signature values are removed. Any failure, including a nesting overflow,
 * replaces the whole value. The input is not returned.
 */
export function redactDiagnostic(text: string): string {
  try {
    return scrubDiagnostic(text);
  } catch {
    return REDACTED;
  }
}

function scrubDiagnostic(text: string): string {
  if (text.length > MAX_EMBEDDED_SCAN) throw new Error('redaction-length');
  const withoutHeaders = maskEmbeddedSecrets(redactStructuredSecrets(text, 0))
    .replace(/(authorization\s*[:=]\s*)([^\r\n]+)/gi, `$1${REDACTED}`)
    .replace(/(cookie\s*[:=]\s*)([^\r\n]+)/gi, `$1${REDACTED}`)
    .replace(/(x-api-key\s*[:=]\s*)([^\r\n]+)/gi, `$1${REDACTED}`)
    .replace(/(\bapi[_-]?key\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)/gi, `$1${REDACTED}`)
    .replace(/\bBearer\s+\S+/gi, `Bearer ${REDACTED}`);
  const withoutUserinfo = redactUserinfo(withoutHeaders);
  return withoutUserinfo.replace(/https?:\/\/[^\s'")]+/gi, (url) => redactUrlText(url));
}

/** JSON object values and quoted forms whose key is a credential name. */
function redactStructuredSecrets(text: string, depth: number): string {
  if (depth > MAX_STRUCTURE_DEPTH) throw new Error('redaction-depth');
  let out = '';
  let index = 0;
  while (index < text.length) {
    const pair = readStructuredPair(text, index);
    if (!pair) {
      if (/[A-Za-z_]/.test(text[index] ?? '')) {
        let end = index + 1;
        while (end < text.length && /[\w%-]/.test(text[end] ?? '')) end += 1;
        out += text.slice(index, end);
        index = end;
        continue;
      }
      out += text[index] ?? '';
      index += 1;
      continue;
    }
    if (!isCredentialParam(pair.name)) {
      const opener = text[pair.valueStart];
      if (opener === '{' || opener === '[') {
        out += text.slice(index, pair.valueStart);
        out += redactStructuredSecrets(text.slice(pair.valueStart, pair.valueEnd), depth + 1);
        index = pair.valueEnd;
        continue;
      }
      out += text.slice(index, pair.valueEnd);
      index = pair.valueEnd;
      continue;
    }
    out += `${text.slice(index, pair.valueStart)}${REDACTED}`;
    index = pair.valueEnd;
  }
  return out;
}

/**
 * Secrets written inside a free-text value (`{"note":"password=X"}`).
 * Field-name redaction does not see those. Only the secret portion is masked.
 * The walk is linear: fixed key and value caps, no nested quantifiers.
 */
function maskEmbeddedSecrets(text: string): string {
  const parts: string[] = [];
  let index = 0;
  let plain = 0;
  const flush = (end: number) => {
    if (end > plain) parts.push(text.slice(plain, end));
    plain = end;
  };
  while (index < text.length) {
    const ch = text[index] ?? '';
    if (!/[A-Za-z_%-]/.test(ch)) {
      index += 1;
      continue;
    }
    const special = matchObviousCredential(text, index);
    if (special) {
      flush(index);
      parts.push(special.replacement);
      index = special.end;
      plain = index;
      continue;
    }
    const pair = matchEmbeddedPair(text, index);
    if (pair) {
      flush(index);
      parts.push(pair.replacement);
      index = pair.end;
      plain = index;
      continue;
    }
    index += 1;
  }
  flush(text.length);
  return parts.join('');
}

function matchEmbeddedPair(
  text: string,
  index: number,
): { replacement: string; end: number } | null {
  const previous = index === 0 ? '' : (text[index - 1] ?? '');
  if (previous !== '' && /[A-Za-z0-9_]/.test(previous)) return null;
  if (!/[A-Za-z_]/.test(text[index] ?? '')) return null;
  let cursor = index + 1;
  const keyLimit = Math.min(text.length, index + MAX_KEY_LEN);
  while (cursor < keyLimit && /[A-Za-z0-9_%-]/.test(text[cursor] ?? '')) cursor += 1;
  const key = text.slice(index, cursor);
  let separatorAt = cursor;
  for (let skipped = 0; skipped < 6 && separatorAt < text.length; skipped += 1) {
    const ch = text[separatorAt] ?? '';
    if (ch !== ' ' && ch !== '\t' && ch !== '\\' && ch !== '"' && ch !== "'") break;
    separatorAt += 1;
  }
  const separator = text[separatorAt];
  if (separator !== ':' && separator !== '=') return null;
  if (!isCredentialParam(key)) return null;
  let valueAt = separatorAt + 1;
  for (let skipped = 0; skipped < 6 && valueAt < text.length; skipped += 1) {
    const ch = text[valueAt] ?? '';
    if (ch !== ' ' && ch !== '\t' && ch !== '\\') break;
    valueAt += 1;
  }
  const quote = text[valueAt];
  if (quote === '"' || quote === "'") {
    const content = valueAt + 1;
    let end = content;
    while (end < text.length) {
      const ch = text[end] ?? '';
      if (ch === '\\') {
        end += 2;
        continue;
      }
      if (ch === quote) break;
      end += 1;
    }
    const keptQuote = text[end] === quote ? quote : '';
    const closeAt = text[end] === quote ? end + 1 : text.length;
    return {
      replacement: `${text.slice(index, content)}${REDACTED}${keptQuote}`,
      end: closeAt,
    };
  }
  // Whitespace, quotes, '&', and '#' end an unquoted value. Commas and
  // semicolons stay inside it, matching the previous query scan.
  let end = valueAt;
  while (
    end < text.length &&
    text[end] !== ' ' &&
    text[end] !== '\t' &&
    text[end] !== '\n' &&
    text[end] !== '\r' &&
    text[end] !== '&' &&
    text[end] !== '#' &&
    text[end] !== '"' &&
    text[end] !== "'"
  ) {
    end += 1;
  }
  if (end === valueAt) return null;
  return { replacement: `${text.slice(index, valueAt)}${REDACTED}`, end };
}

function matchObviousCredential(
  text: string,
  index: number,
): { replacement: string; end: number } | null {
  const previous = index === 0 ? '' : (text[index - 1] ?? '');
  if (previous !== '' && /[A-Za-z0-9_]/.test(previous)) return null;
  const ch = text[index] ?? '';
  if (
    ch !== 'b' &&
    ch !== 'B' &&
    ch !== 's' &&
    ch !== 'S' &&
    ch !== 'e' &&
    ch !== 'E' &&
    ch !== '-'
  ) {
    return null;
  }
  const bearer = text.slice(index, index + 7);
  if (bearer.toLowerCase() === 'bearer ' || bearer.toLowerCase() === 'bearer\t') {
    const value = readToken(text, index + 7);
    if (!value) return null;
    return { replacement: `${bearer}${REDACTED}`, end: value.end };
  }
  const prefix = text.slice(index, index + 10).toLowerCase();
  if (prefix.startsWith('sb_secret_')) {
    const value = readToken(text, index + 'sb_secret_'.length);
    if (!value || value.end - (index + 'sb_secret_'.length) < 4) return null;
    return { replacement: `sb_secret_${REDACTED}`, end: value.end };
  }
  if (prefix.startsWith('sk-') || prefix.startsWith('sk_')) {
    const mark = prefix.startsWith('sk-') ? 3 : 3;
    const value = readToken(text, index + mark);
    if (!value || value.end - (index + mark) < 8) return null;
    return { replacement: `${text.slice(index, index + mark)}${REDACTED}`, end: value.end };
  }
  if (text.startsWith('-----BEGIN ', index)) {
    const marker = 'PRIVATE KEY-----';
    const headerAt = text.indexOf(marker, index);
    if (headerAt === -1 || headerAt - index > 40) return null;
    const headerStop = headerAt + marker.length;
    const endAt = text.indexOf('-----END ', headerStop);
    if (endAt === -1) {
      return {
        replacement: `${text.slice(index, headerStop)}\n${REDACTED}`,
        end: text.length,
      };
    }
    let closeEnd = endAt;
    const closeLimit = Math.min(text.length, endAt + 80);
    while (closeEnd < closeLimit && text[closeEnd] !== '\n' && text[closeEnd] !== '"') {
      closeEnd += 1;
    }
    return {
      replacement: `${text.slice(index, headerStop)}\n${REDACTED}\n${text.slice(endAt, closeEnd)}`,
      end: closeEnd,
    };
  }
  if (text.startsWith('eyJ', index)) {
    const end = readJwt(text, index);
    if (end !== null) return { replacement: REDACTED, end };
  }
  return null;
}

function readToken(text: string, start: number): { end: number } | null {
  let end = start;
  while (end < text.length && /[A-Za-z0-9_\-~.+/=]/.test(text[end] ?? '')) end += 1;
  if (end === start) return null;
  return { end };
}

/** Three base64url segments. Fixed caps, so a near-match stays linear. */
function readJwt(text: string, start: number): number | null {
  let cursor = start;
  for (let part = 0; part < 3; part += 1) {
    const partStart = cursor;
    while (cursor < text.length && /[A-Za-z0-9_-]/.test(text[cursor] ?? '')) cursor += 1;
    if (cursor - partStart < 10) return null;
    if (part < 2) {
      if (text[cursor] !== '.') return null;
      cursor += 1;
    }
  }
  return cursor;
}

function readStructuredPair(
  text: string,
  start: number,
): { name: string; valueStart: number; valueEnd: number } | null {
  const name = readStructuredKey(text, start);
  if (!name) return null;
  let cursor = name.end;
  while (text[cursor] === ' ' || text[cursor] === '\t') cursor += 1;
  if (text[cursor] !== ':') return null;
  cursor += 1;
  while (text[cursor] === ' ' || text[cursor] === '\t') cursor += 1;
  const valueStart = cursor;
  if (text[cursor] === '{' || text[cursor] === '[') {
    const end = readBalanced(text, cursor);
    if (end === null) return null;
    return { name: name.name, valueStart, valueEnd: end };
  }
  const quote = text[cursor];
  if (quote === '"' || quote === "'") {
    cursor += 1;
    while (cursor < text.length) {
      if (text[cursor] === '\\') {
        cursor += 2;
        continue;
      }
      if (text[cursor] === quote) return { name: name.name, valueStart, valueEnd: cursor + 1 };
      cursor += 1;
    }
    return null;
  }
  while (cursor < text.length && !/[\s,}]/.test(text[cursor] ?? '')) cursor += 1;
  if (cursor === valueStart) return null;
  return { name: name.name, valueStart, valueEnd: cursor };
}

/** Matching brace or bracket, including ones inside quoted strings. */
function readBalanced(text: string, start: number): number | null {
  const open = text[start];
  const close = open === '{' ? '}' : open === '[' ? ']' : null;
  if (!close) return null;
  let depth = 0;
  let cursor = start;
  while (cursor < text.length) {
    const ch = text[cursor];
    if (ch === '"' || ch === "'") {
      cursor += 1;
      while (cursor < text.length) {
        if (text[cursor] === '\\') {
          cursor += 2;
          continue;
        }
        if (text[cursor] === ch) {
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return cursor + 1;
    }
    cursor += 1;
  }
  return null;
}

function readStructuredKey(text: string, start: number): { name: string; end: number } | null {
  const quote = text[start];
  if (quote === '"' || quote === "'") {
    let cursor = start + 1;
    let name = '';
    while (cursor < text.length) {
      if (text[cursor] === '\\') {
        name += text[cursor + 1] ?? '';
        cursor += 2;
        continue;
      }
      if (text[cursor] === quote) return { name, end: cursor + 1 };
      name += text[cursor] ?? '';
      cursor += 1;
    }
    return null;
  }
  if (!/[A-Za-z_]/.test(quote ?? '')) return null;
  let cursor = start + 1;
  while (cursor < text.length && /[\w-]/.test(text[cursor] ?? '')) cursor += 1;
  return { name: text.slice(start, cursor), end: cursor };
}

/** `scheme://userinfo@host` without letting a long letter run backtrack. */
function redactUserinfo(text: string): string {
  let out = '';
  let index = 0;
  while (index < text.length) {
    const scheme = text.indexOf('://', index);
    if (scheme === -1) {
      out += text.slice(index);
      break;
    }
    let start = scheme - 1;
    while (start >= index) {
      const code = text.charCodeAt(start);
      const ok =
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        text[start] === '+' ||
        text[start] === '.' ||
        text[start] === '-';
      if (!ok) break;
      start -= 1;
    }
    start += 1;
    const first = text.charCodeAt(start);
    if (start >= scheme || first < 65 || (first > 90 && first < 97) || first > 122) {
      out += text.slice(index, scheme + 3);
      index = scheme + 3;
      continue;
    }
    const slash = text.indexOf('/', scheme + 3);
    const at = text.indexOf('@', scheme + 3);
    if (at === -1 || at - scheme > 512 || (slash !== -1 && slash < at)) {
      out += text.slice(index, scheme + 3);
      index = scheme + 3;
      continue;
    }
    out += `${text.slice(index, scheme + 3)}${REDACTED}`;
    index = at;
  }
  return out;
}

function redactUrlText(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    const search = scrubPairList(url.search);
    url.search = search.startsWith('?') || search === '' ? search : `?${search}`;
    url.hash = scrubFragment(url.hash);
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
      .map((pair) => {
        if (isCredentialParam(pair.name)) return `${pair.name}=${REDACTED}`;
        if (pair.bare) return pair.name;
        return `${pair.name}=${pair.value}`;
      })
      .join(separator)
  );
}

function scrubFragment(hash: string): string {
  if (hash === '' || hash === '#') return hash;
  let body = hash.slice(1);
  let route = '';
  if (body.startsWith('!/')) {
    route = '!/';
    body = body.slice(2);
  } else if (body.startsWith('!') || body.startsWith('/')) {
    route = body.slice(0, 1);
    body = body.slice(1);
  }
  const queryAt = body.indexOf('?');
  if (queryAt >= 0) {
    const params = scrubPairList(`?${body.slice(queryAt + 1)}`);
    return `#${route}${body.slice(0, queryAt)}${params}`;
  }
  if (!body.includes('=')) {
    return isCredentialParam(body) ? `#${route}${body}=${REDACTED}` : hash;
  }
  return `#${route}${scrubPairList(body)}`;
}

export function serviceWorkerRequest(headers: { get(name: string): string | undefined }): boolean {
  return headers.get('service-worker') !== undefined;
}

/** Decode before lowercasing. A superset of the owner writer's credential names. */
export function isCredentialParam(name: string): boolean {
  const normalized = normalizeCredentialName(name);
  if (PLAIN_FIELDS.has(normalized)) return false;
  const collapsed = normalized.replace(/_/g, '');
  if (collapsed === 'phpsessid' || collapsed === 'wpnonce') return true;
  if (TOKEN_KEYS.has(normalized) || normalized === 'key' || normalized === 'signature') return true;
  if (
    normalized.endsWith('_signature') ||
    normalized.endsWith('_code') ||
    normalized.endsWith('_key')
  ) {
    return true;
  }
  const stripped = normalized.replace(/^(?:x_)+/, '');
  if (stripped !== normalized && (TOKEN_KEYS.has(stripped) || stripped === 'signature'))
    return true;
  return PREFIXED_TOKEN_KEYS.some((base) => normalized.endsWith(`_${base}`));
}

function normalizeCredentialName(name: string): string {
  const decoded = stripBrackets(decodeRepeated(name.replace(/\+/g, ' '))).trim();
  const camel = decoded
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
  return stripBrackets(camel.toLowerCase().replace(/-/g, '_').replace(/_+/g, '_'));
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

/** Same credential shapes as CREDENTIAL_URL_CASES. Private hosts are a separate refusal. */
export function credentialUrlProblem(url: string): 'userinfo' | 'query' | 'fragment' | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') return 'userinfo';
  if (pairsHaveCredential([...rawPairs(parsed.search), ...pathParams(parsed.pathname)])) {
    return 'query';
  }
  if (pairsHaveCredential(fragmentPairs(parsed.hash))) return 'fragment';
  return null;
}

function hasToken(url: URL): boolean {
  return pairsHaveCredential([
    ...rawPairs(url.search),
    ...fragmentPairs(url.hash),
    ...pathParams(url.pathname),
  ]);
}

function pairsHaveCredential(pairs: ReadonlyArray<{ name: string }>): boolean {
  return pairs.some((pair) => pair.name !== '' && isCredentialParam(pair.name));
}

function sideEffectReason(url: URL): string | null {
  for (const segment of url.pathname.split('/')) {
    if (segment === '') continue;
    const effect = effectOfTokens(pathTokens(segment));
    if (effect) return effect;
  }
  for (const pair of [
    ...rawPairs(url.search),
    ...fragmentPairs(url.hash),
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
    .split(/[-_.\s/]+/)
    .filter((token) => token !== '');
}

function effectOfTokens(tokens: readonly string[]): string | null {
  if (tokens.length === 0) return null;
  const collapsed = tokens.join('');
  const whole = tokens.length === 1;
  if (
    tokens.some((token) => token === 'unsub' || token.startsWith('unsubscribe')) ||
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
  const head = tokens[0];
  if (head && SHORT_SIDE_EFFECTS.has(head)) {
    if (whole || (tokens.length === 2 && ACTION_TAILS.has(tokens[1] ?? ''))) {
      return 'side-effect-get';
    }
  }
  if (
    tokens.some((token) => SIDE_EFFECT_TOKENS.has(token) && !SHORT_SIDE_EFFECTS.has(token)) ||
    (whole && SIDE_EFFECT_TOKENS.has(collapsed) && !SHORT_SIDE_EFFECTS.has(collapsed))
  ) {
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

function fragmentPairs(hash: string): Array<{ name: string; value: string; bare: boolean }> {
  if (hash === '' || hash === '#') return [];
  let body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (body.startsWith('!/')) body = body.slice(2);
  else if (body.startsWith('!') || body.startsWith('/')) body = body.slice(1);
  const queryAt = body.indexOf('?');
  const params = queryAt >= 0 ? body.slice(queryAt + 1) : body;
  return rawPairs(params);
}

function rawPairs(raw: string): Array<{ name: string; value: string; bare: boolean }> {
  const text = raw.replace(/^[?#]/, '');
  if (text === '') return [];
  const pairs: Array<{ name: string; value: string; bare: boolean }> = [];
  for (const part of text.split(/[&;]/)) {
    if (part === '') continue;
    const eq = part.indexOf('=');
    if (eq < 0) pairs.push({ name: part, value: '', bare: true });
    else pairs.push({ name: part.slice(0, eq), value: part.slice(eq + 1), bare: false });
  }
  return pairs;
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
