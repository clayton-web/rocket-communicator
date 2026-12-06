import { readSyntheticPage, type ExecutionRecord } from './playwright-adapter';
import type { ExecutionBudget } from './rules';

/**
 * One-entry workflow table. The shape (id, version, and execute) is the stand-in for
 * the later AgentCapability registry. It is not an orchestration framework.
 */
export interface AgentCapability {
  id: string;
  version: string;
  instructions: string;
  permittedOrigins: readonly string[];
  tools: readonly string[];
  boundary: string;
  expectedOutputs: readonly string[];
  verification: string;
  execute(input: { targetUrl: string }, budget: ExecutionBudget): Promise<ExecutionRecord>;
}

export const SYNTHETIC_PAGE_READ: AgentCapability = {
  id: 'synthetic-page-read',
  version: '1',
  instructions:
    "Read the authorized localhost synthetic page and keep only Core's own read-back of the verification text.",
  permittedOrigins: ['http://127.0.0.1', 'http://localhost'],
  tools: ['browser-deterministic'],
  boundary: 'loopback fixtures only; no external site',
  expectedOutputs: ['verificationReference'],
  verification:
    'A second navigation reads [data-core-verification]. That text, not the first read, is the verification reference.',
  execute(input, budget) {
    return readSyntheticPage(input.targetUrl, budget);
  },
};

export const WORKFLOWS: readonly AgentCapability[] = [SYNTHETIC_PAGE_READ];

export function findWorkflow(id: string): AgentCapability | null {
  return WORKFLOWS.find((workflow) => workflow.id === id) ?? null;
}
