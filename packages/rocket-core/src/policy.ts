import type { AgentCapability } from './capability.js';
import { budgetBreach, injectionSuspected, type BudgetUsage } from './execution.js';

export type PolicyRefusal =
  'origin_denied' | 'budget_breach' | 'injection_suspected' | 'core_disabled';

export type PolicyCheck =
  | { readonly outcome: 'proceed' }
  | { readonly outcome: 'approval_required' }
  | { readonly outcome: 'refused'; readonly failure: PolicyRefusal; readonly detail: string };

/**
 * Origin allowlist drawn from the capability entry.
 * Protocol, hostname, and port must all match. An entry without a port is the
 * default port for that protocol, not every port on the host.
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
  const breach = budgetBreach(input.projected, input.capability.budget);
  if (breach) {
    return { outcome: 'refused', failure: 'budget_breach', detail: breach };
  }
  if (input.untrustedText !== undefined && injectionSuspected(input.untrustedText)) {
    return { outcome: 'refused', failure: 'injection_suspected', detail: 'injection_suspected' };
  }
  return { outcome: 'proceed' };
}
