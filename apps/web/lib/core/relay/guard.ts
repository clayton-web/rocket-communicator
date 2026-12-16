import type { RouteDecision } from '../g1/policy';

/**
 * Server-side gates applied before any relay submit (not wired to a route yet).
 * The relay key itself can start any task on its routine, so these gates, not the key,
 * decide who may start a job, what it may do and how many runs are allowed.
 */
export interface RelayGateInput {
  readonly ownerAuthenticated: boolean;
  readonly organizationId: string;
  /** Comma list of organization ids allowed to use the relay. Empty means none. */
  readonly allowedOrganizations: string | undefined;
  readonly decision: RouteDecision;
  readonly jobsTodayForOrganization: number;
  readonly jobsInFlightForOrganization: number;
  readonly limits?: Partial<RelayLimits>;
}

export interface RelayLimits {
  readonly perDay: number;
  readonly inFlight: number;
}

export const RELAY_DEFAULT_LIMITS: RelayLimits = { perDay: 40, inFlight: 3 };

export type RelayGateResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | 'not_owner'
        | 'org_not_allowed'
        | 'restricted_source'
        | 'consequential_needs_approval'
        | 'daily_limit'
        | 'concurrency_limit';
    };

function allowed(list: string | undefined, organizationId: string): boolean {
  return (list ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(organizationId);
}

/** Owner session, allowed organization, policy route, daily cap and in-flight cap, in that order. */
export function checkRelayGate(input: RelayGateInput): RelayGateResult {
  if (!input.ownerAuthenticated) return { ok: false, reason: 'not_owner' };
  if (!allowed(input.allowedOrganizations, input.organizationId)) {
    return { ok: false, reason: 'org_not_allowed' };
  }
  if (input.decision.route === 'core_explains') return { ok: false, reason: 'restricted_source' };
  if (input.decision.route === 'approval_flow') {
    return { ok: false, reason: 'consequential_needs_approval' };
  }
  const limits = { ...RELAY_DEFAULT_LIMITS, ...input.limits };
  if (input.jobsTodayForOrganization >= limits.perDay) return { ok: false, reason: 'daily_limit' };
  if (input.jobsInFlightForOrganization >= limits.inFlight) {
    return { ok: false, reason: 'concurrency_limit' };
  }
  return { ok: true };
}

/** Daily and in-flight caps from server config; invalid values fall back to the defaults. */
export function relayLimitsFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RelayLimits {
  const read = (name: string, fallback: number) => {
    const raw = env[name];
    // Unset or blank keeps the default (Number('') is 0, which would silently disable the relay).
    if (raw === undefined || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 500 ? n : fallback;
  };
  return {
    perDay: read('CORE_G1_RELAY_DAILY_LIMIT', RELAY_DEFAULT_LIMITS.perDay),
    inFlight: read('CORE_G1_RELAY_INFLIGHT_LIMIT', RELAY_DEFAULT_LIMITS.inFlight),
  };
}
