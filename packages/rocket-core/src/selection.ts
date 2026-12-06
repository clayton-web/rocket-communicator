import type { AgentCapability } from './capability.js';

export const SELECTION_FAILURES = ['unknown', 'disabled', 'duplicate'] as const;

export type SelectionFailure = (typeof SELECTION_FAILURES)[number];

export type SelectionResult =
  | { readonly outcome: 'selected'; readonly capability: AgentCapability }
  | { readonly outcome: 'refused'; readonly failure: SelectionFailure };

/**
 * Deterministic selection. Unknown, disabled, and duplicate ids fail closed.
 * Version is matched when provided; omitting it fails closed when more than one version exists.
 */
export function selectCapability(
  registry: readonly AgentCapability[],
  id: string,
  version?: string,
): SelectionResult {
  const matches = registry.filter(
    (entry) => entry.id === id && (version === undefined || entry.version === version),
  );
  if (matches.length === 0) {
    return { outcome: 'refused', failure: 'unknown' };
  }
  if (matches.length > 1) {
    return { outcome: 'refused', failure: 'duplicate' };
  }
  const capability = matches[0];
  if (capability === undefined || !capability.enabled) {
    return { outcome: 'refused', failure: 'disabled' };
  }
  return { outcome: 'selected', capability };
}
