import { classifyRequest } from './classify-request.js';
import { isLocalName, isPrivateAddress } from './destinations.js';
import { prohibitedSource } from './prohibited-sources.js';

/**
 * Step 6 public browsing targets. Reusable operational knowledge.
 * The weather fallback is not a seventh primary target: it is used only when
 * the primary weather host cannot be reached. Prohibited sources are not
 * listed here and are denied first by `prohibitedSource`.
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
 * BX-10 site-policy check for one URL. Prohibited sources win before the
 * allowlist. Anything the shared classifier does not mark read-only is refused.
 * This does not fetch, and it does not bypass the gate.
 */
export function assessStep6Browse(url: string): Step6BrowseDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'not-read-only' };
  }
  const source = prohibitedSource(parsed.hostname);
  if (source) return { ok: false, reason: 'prohibited', source: source.id };
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'not-read-only' };
  if (parsed.port !== '' && parsed.port !== '443') return { ok: false, reason: 'not-permitted' };
  if (isLocalName(parsed.hostname) || isPrivateAddress(parsed.hostname)) {
    return { ok: false, reason: 'not-permitted' };
  }
  const classified = classifyRequest({
    method: 'GET',
    url,
    initiator: 'navigation',
  });
  if (classified.effect === 'prohibited') {
    return { ok: false, reason: 'prohibited', source: classified.source };
  }
  if (classified.effect !== 'read_only' || !classified.forwardable) {
    return { ok: false, reason: 'not-read-only' };
  }
  const target = step6TargetForHost(parsed.hostname);
  if (!target) return { ok: false, reason: 'not-permitted' };
  return { ok: true, targetId: target.id, host: parsed.hostname.toLowerCase() };
}

export function step6FallbackTarget(targetId: string): Step6BrowseTarget | null {
  const current = STEP6_BROWSE_TARGETS.find((target) => target.id === targetId);
  if (!current?.fallbackId) return null;
  return STEP6_BROWSE_TARGETS.find((target) => target.id === current.fallbackId) ?? null;
}
