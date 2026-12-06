import {
  CANCEL_CAPABILITY,
  CORE_CAPABILITY_REGISTRY,
  REPORT_CAPABILITY,
  SYNTHETIC_PAGE_READ_CAPABILITY,
  selectCapability,
  type AgentCapability,
} from '@aicaa/rocket-core';

/**
 * Web binding for the code-defined registry. Execution stays in the Playwright adapter.
 */
export {
  CANCEL_CAPABILITY,
  CORE_CAPABILITY_REGISTRY,
  REPORT_CAPABILITY,
  SYNTHETIC_PAGE_READ_CAPABILITY,
  selectCapability,
  type AgentCapability,
};

export const SYNTHETIC_PAGE_READ = SYNTHETIC_PAGE_READ_CAPABILITY;

export function findWorkflow(id: string): AgentCapability | null {
  const selected = selectCapability(CORE_CAPABILITY_REGISTRY, id);
  return selected.outcome === 'selected' ? selected.capability : null;
}
