import { MS_A_BUDGET, type ExecutionBudget, type WorkflowDefinition } from './execution.js';

/** Kinds the registry can express. No `ai` entry is registered in this phase. */
export const CAPABILITY_KINDS = ['deterministic', 'ai'] as const;

export type CapabilityKind = (typeof CAPABILITY_KINDS)[number];

/**
 * Code-defined capability contract (ADR-004, ADR-022).
 * Entries are data. Adapters that perform work live outside this package.
 */
export interface AgentCapability {
  readonly id: string;
  readonly version: string;
  readonly kind: CapabilityKind;
  readonly owningApplication: string;
  readonly description: string;
  readonly instructions: string;
  readonly permittedOrigins: readonly string[];
  readonly tools: readonly string[];
  readonly boundary: string;
  readonly expectedOutputs: readonly string[];
  readonly verification: string;
  readonly budget: ExecutionBudget;
  readonly consequential: boolean;
  readonly enabled: boolean;
  /** When true, the coordinator delegates through the execution interface. */
  readonly delegates: boolean;
}

export const SYNTHETIC_PAGE_READ_CAPABILITY: AgentCapability = {
  id: 'synthetic-page-read',
  version: '1',
  kind: 'deterministic',
  owningApplication: 'rocket-core',
  description: 'Read a loopback synthetic page.',
  instructions:
    "Read the authorized localhost synthetic page and keep only Core's own read-back of the verification text.",
  permittedOrigins: ['http://127.0.0.1', 'http://localhost'],
  tools: ['browser-deterministic'],
  boundary: 'loopback fixtures only; no external site',
  expectedOutputs: ['verificationReference'],
  verification:
    'A second navigation reads [data-core-verification]. That text, not the first read, is the verification reference.',
  budget: MS_A_BUDGET,
  consequential: false,
  enabled: true,
  delegates: true,
};

export const REPORT_CAPABILITY: AgentCapability = {
  id: 'report',
  version: '1',
  kind: 'deterministic',
  owningApplication: 'rocket-core',
  description: 'Deterministic on-demand report over recorded Core rows.',
  instructions: 'Build the deterministic Core report over recorded rows.',
  permittedOrigins: [],
  tools: [],
  boundary: 'read recorded Core rows only',
  expectedOutputs: ['report'],
  verification: 'The report is a pure function of recorded rows.',
  budget: MS_A_BUDGET,
  consequential: false,
  enabled: true,
  delegates: false,
};

export const CANCEL_CAPABILITY: AgentCapability = {
  id: 'cancel',
  version: '1',
  kind: 'deterministic',
  owningApplication: 'rocket-core',
  description: 'Record a cancel turn without launching a browser.',
  instructions: 'Record a cancel turn. No browser is launched.',
  permittedOrigins: [],
  tools: [],
  boundary: 'no browser',
  expectedOutputs: [],
  verification: 'No execution is started.',
  budget: MS_A_BUDGET,
  consequential: false,
  enabled: true,
  delegates: false,
};

/** The only registry. Adding an entry is a reviewed code change. */
export const CORE_CAPABILITY_REGISTRY: readonly AgentCapability[] = [
  SYNTHETIC_PAGE_READ_CAPABILITY,
  REPORT_CAPABILITY,
  CANCEL_CAPABILITY,
];

export function toWorkflowDefinition(capability: AgentCapability): WorkflowDefinition {
  return {
    id: capability.id,
    version: capability.version,
    instructions: capability.instructions,
    permittedOrigins: capability.permittedOrigins,
    tools: capability.tools,
    boundary: capability.boundary,
    expectedOutputs: capability.expectedOutputs,
    verification: capability.verification,
  };
}
