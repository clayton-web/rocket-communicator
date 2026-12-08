import type { AgentCapability } from './capability.js';
import { budgetBreach, injectionSuspected, type BudgetUsage } from './execution.js';

export type PolicyRefusal =
  'origin_denied' | 'budget_breach' | 'injection_suspected' | 'core_disabled';

export type PolicyCheck =
  | { readonly outcome: 'proceed' }
  | { readonly outcome: 'approval_required' }
  | { readonly outcome: 'refused'; readonly failure: PolicyRefusal; readonly detail: string };

/**
 * Origin allowlist drawn from the capability entry. The loopback rule is the same
 * comparison the adapter enforces: http, no credentials, hostname equal to an entry.
 */
export function originAllowed(targetUrl: string, permittedOrigins: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '') {
    return false;
  }
  return permittedOrigins.some((entry) => {
    let allowed: URL;
    try {
      allowed = new URL(entry);
    } catch {
      return false;
    }
    if (url.protocol !== allowed.protocol || url.hostname !== allowed.hostname) return false;
    // A grant that names a port matches only that port. A host grant has no port.
    if (allowed.port !== '') return url.port === allowed.port;
    return true;
  });
}

/**
 * Scheme, host, and port. An empty port does not match an explicit port.
 * This is the run allowlist after the exact origin is pinned.
 */
export function exactOriginAllowed(targetUrl: string, exactOrigins: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '') return false;
  return exactOrigins.some((entry) => {
    let allowed: URL;
    try {
      allowed = new URL(entry);
    } catch {
      return false;
    }
    return (
      url.protocol === allowed.protocol &&
      url.hostname === allowed.hostname &&
      url.port === allowed.port
    );
  });
}

/**
 * Permission, risk, and budget checks that run before any delegation.
 * A consequential action stops as approval required. The result cannot approve it.
 */
export function checkDelegationPolicy(input: {
  readonly capability: AgentCapability;
  readonly targetUrl: string | null;
  readonly projected: BudgetUsage;
  readonly coreEnabled: boolean;
  readonly untrustedText?: string;
  /** Pinned scheme+host+port for an AI run. Compared exactly when set. */
  readonly exactOrigin?: string | null;
}): PolicyCheck {
  if (!input.coreEnabled) {
    return { outcome: 'refused', failure: 'core_disabled', detail: 'core_disabled' };
  }
  if (input.capability.consequential) {
    return { outcome: 'approval_required' };
  }
  if (input.capability.permittedOrigins.length > 0) {
    if (
      input.targetUrl === null ||
      !originAllowed(input.targetUrl, input.capability.permittedOrigins)
    ) {
      return { outcome: 'refused', failure: 'origin_denied', detail: 'origin_denied' };
    }
  }
  if (input.exactOrigin) {
    if (input.targetUrl === null || !exactOriginAllowed(input.targetUrl, [input.exactOrigin])) {
      return { outcome: 'refused', failure: 'origin_denied', detail: 'origin_denied' };
    }
  }
  const breach = budgetBreach(input.projected, input.capability.budget);
  if (breach) {
    return { outcome: 'refused', failure: 'budget_breach', detail: breach };
  }
  if (input.untrustedText !== undefined && injectionSuspected(input.untrustedText)) {
    return { outcome: 'refused', failure: 'injection_suspected', detail: 'injection_suspected' };
  }
  return { outcome: 'proceed' };
}
