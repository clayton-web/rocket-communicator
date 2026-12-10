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

const SIDE_EFFECT_SEGMENTS = new Set([
  'unsubscribe',
  'confirm',
  'confirmation',
  'opt-out',
  'optout',
  'opt_out',
  'delete',
  'remove',
  'logout',
  'sign-out',
  'signout',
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
  const initiator = input.initiator ?? 'navigation';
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
  if (initiator === 'unknown') return refuse('ambiguous', 'ambiguous');
  const method = input.method.toUpperCase();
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

export function initiatorFromHeaders(headers: {
  get(name: string): string | undefined;
}): RequestInitiator {
  const value = headers.get('x-s2-initiator')?.trim().toLowerCase();
  if (
    value === 'form' ||
    value === 'email' ||
    value === 'link' ||
    value === 'unknown' ||
    value === 'navigation' ||
    value === 'service-worker'
  ) {
    return value;
  }
  return 'navigation';
}

export function serviceWorkerRequest(headers: { get(name: string): string | undefined }): boolean {
  if (headers.get('service-worker') !== undefined) return true;
  return headers.get('x-s2-from')?.trim().toLowerCase() === 'worker';
}

/** Same credential-name rule the owner writer uses for N3 URL gaps. */
export function isCredentialParam(name: string): boolean {
  let normalized = name.trim().toLowerCase();
  try {
    normalized = decodeURIComponent(normalized);
  } catch {
    // keep the raw name
  }
  normalized = normalized.replace(/-/g, '_');
  if (TOKEN_KEYS.has(normalized)) return true;
  const stripped = normalized.replace(/^(?:x_)+/, '');
  if (stripped !== normalized && TOKEN_KEYS.has(stripped)) return true;
  return PREFIXED_TOKEN_KEYS.some((base) => normalized.endsWith(`_${base}`));
}

function hasToken(url: URL): boolean {
  for (const key of url.searchParams.keys()) {
    if (isCredentialParam(key)) return true;
  }
  const fragment = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  if (fragment === '') return false;
  if (!fragment.includes('=')) return isCredentialParam(fragment);
  for (const key of new URLSearchParams(fragment).keys()) {
    if (isCredentialParam(key)) return true;
  }
  return false;
}

function sideEffectReason(url: URL): string | null {
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  for (const segment of segments) {
    const name = segment.toLowerCase();
    if (name === 'unsubscribe') return 'unsubscribe';
    if (name === 'confirm' || name === 'confirmation') return 'confirm';
    if (SIDE_EFFECT_SEGMENTS.has(name)) return 'side-effect-get';
  }
  for (const [key, value] of url.searchParams) {
    const name = key.toLowerCase();
    if (name === 'unsubscribe') return 'unsubscribe';
    if (name === 'confirm' || name === 'confirmation') return 'confirm';
    if (SIDE_EFFECT_SEGMENTS.has(name)) return 'side-effect-get';
    if (
      (name === 'action' || name === 'op') &&
      (SIDE_EFFECT_SEGMENTS.has(value.toLowerCase()) || value.toLowerCase() === 'confirm')
    ) {
      if (value.toLowerCase() === 'unsubscribe') return 'unsubscribe';
      if (value.toLowerCase() === 'confirm') return 'confirm';
      return 'side-effect-get';
    }
  }
  return null;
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
