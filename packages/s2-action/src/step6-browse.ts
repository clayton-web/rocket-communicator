import { classifyRequest, credentialUrlProblem } from './classify-request.js';
import { isLocalName, normalizeIp } from './destinations.js';
import { prohibitedSource } from './prohibited-sources.js';

export type Step6BrowseDecision =
  | { readonly ok: true; readonly host: string }
  | {
      readonly ok: false;
      readonly reason: 'prohibited' | 'not-permitted' | 'not-read-only';
      readonly source?: string;
    };

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

/**
 * Operator-maintained exact hosts, after both owner and platform authorization.
 * Invalid configuration fails closed as a whole. Never read this from a turn.
 */
export function readConversationAuthorizedSourceHosts(
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const raw = env.CORE_CONVERSATION_AUTHORIZED_SOURCE_HOSTS?.trim();
  if (!raw) return [];
  const hosts = raw.split(',').map((host) => host.trim().toLowerCase().replace(/\.$/, ''));
  if (
    hosts.some(
      (host) =>
        host.length > 253 ||
        !host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        !prohibitedSource(host),
    )
  ) {
    return [];
  }
  return Object.freeze([...new Set(hosts)].sort());
}

/**
 * HTTPS research only. Deny restricted sources unless explicitly configured, literal IPs,
 * credentials, local destinations, and consequential URLs.
 * A successful URL check still requires a pinned public DNS destination.
 */
export function assessStep6Browse(
  url: string,
  authorizedSourceHosts: readonly string[] = [],
): Step6BrowseDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'not-read-only' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'not-read-only' };
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    return { ok: false, reason: 'not-permitted' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'not-read-only' };
  }
  if (isLocalName(parsed.hostname) || normalizeIp(parsed.hostname) !== null) {
    return { ok: false, reason: 'not-permitted' };
  }
  // The paired app is never a generic conversation/browser target.
  if (hostMatches(parsed.hostname.toLowerCase().replace(/\.+$/, ''), 'messages.google.com')) {
    return { ok: false, reason: 'prohibited', source: 'messages' };
  }
  if (credentialUrlProblem(url)) return { ok: false, reason: 'not-read-only' };
  const classified = classifyRequest(
    { method: 'GET', url: parsed.href, initiator: 'navigation' },
    authorizedSourceHosts,
  );
  if (classified.effect === 'prohibited') {
    return { ok: false, reason: 'prohibited', source: classified.source };
  }
  if (classified.effect !== 'read_only' || !classified.forwardable) {
    return { ok: false, reason: 'not-read-only' };
  }
  return { ok: true, host: parsed.hostname.toLowerCase() };
}
