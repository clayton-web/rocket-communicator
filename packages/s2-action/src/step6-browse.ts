import { classifyRequest, credentialUrlProblem } from './classify-request.js';
import { isLocalName, normalizeIp } from './destinations.js';
import { prohibitedSource } from './prohibited-sources.js';

/**
 * Public page reads for conversation. Weather fallback hosts stay listed so a
 * failed primary weather fetch can still be retried. Conversation reads are not
 * limited to this list.
 */
export interface Step6BrowseTarget {
  readonly id: string;
  readonly hosts: readonly string[];
  readonly role: string;
  /** Another target id, tried only after a transport failure of this one. */
  readonly fallbackId?: string;
}

export const STEP6_BROWSE_TARGETS: readonly Step6BrowseTarget[] = [
  {
    id: 'statcan',
    hosts: ['statcan.gc.ca'],
    role: 'demographic and population research',
  },
  {
    id: 'cmhc',
    hosts: ['cmhc-schl.gc.ca'],
    role: 'rental market statistics and housing research',
  },
  {
    id: 'bc-provincial',
    hosts: ['www2.gov.bc.ca'],
    role: 'provincial regulatory research',
  },
  {
    id: 'coquitlam',
    hosts: ['coquitlam.ca'],
    role: 'municipal regulations and development information',
  },
  {
    id: 'weather',
    hosts: ['theweathernetwork.com'],
    role: 'weather',
    fallbackId: 'weather-fallback',
  },
  {
    id: 'weather-fallback',
    hosts: ['weather.gc.ca'],
    role: 'weather fallback when the primary weather host cannot be reached',
  },
  {
    id: 'wikipedia',
    hosts: ['wikipedia.org'],
    role: 'general reference',
  },
];

export type Step6BrowseDecision =
  | { readonly ok: true; readonly targetId: string; readonly host: string }
  | {
      readonly ok: false;
      readonly reason: 'prohibited' | 'not-permitted' | 'not-read-only';
      readonly source?: string;
    };

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function step6TargetForHost(host: string): Step6BrowseTarget | null {
  const normalized = host.toLowerCase().replace(/\.+$/, '');
  for (const target of STEP6_BROWSE_TARGETS) {
    if (target.hosts.some((suffix) => hostMatches(normalized, suffix))) return target;
  }
  return null;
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
  const target = step6TargetForHost(parsed.hostname);
  return {
    ok: true,
    targetId: target?.id ?? 'public',
    host: parsed.hostname.toLowerCase(),
  };
}

export function step6FallbackTarget(targetId: string): Step6BrowseTarget | null {
  const current = STEP6_BROWSE_TARGETS.find((target) => target.id === targetId);
  if (!current?.fallbackId) return null;
  return STEP6_BROWSE_TARGETS.find((target) => target.id === current.fallbackId) ?? null;
}
