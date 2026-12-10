export const CORE_STATUSES = [
  'pending',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
  'outcome_uncertain',
] as const;

export type CoreStatus = (typeof CORE_STATUSES)[number];

const TRANSITIONS: Record<CoreStatus, readonly CoreStatus[]> = {
  pending: ['running', 'cancelled', 'failed', 'completed'],
  running: ['awaiting_approval', 'completed', 'failed', 'cancelled', 'outcome_uncertain'],
  awaiting_approval: ['running', 'cancelled', 'failed', 'outcome_uncertain'],
  completed: [],
  failed: [],
  cancelled: [],
  outcome_uncertain: [],
};

export function canTransition(from: CoreStatus, to: CoreStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface ExecutionBudget {
  maxSteps: number;
  maxAiTokens: number;
  maxDurationMs: number;
  maxReadOnlyRetries: number;
  maxEstimatedCostUsd: number;
}

/** Budgets accepted for WP-RC-A′. Zero AI tokens. */
export const MS_A_BUDGET: ExecutionBudget = {
  maxSteps: 20,
  maxAiTokens: 0,
  maxDurationMs: 120_000,
  maxReadOnlyRetries: 2,
  maxEstimatedCostUsd: 0.05,
};

/**
 * Action backstop for an AI browser task (OD-3 amended).
 * This counts actions, not a fixed planner-step quota.
 */
export const ACTION_BACKSTOP = 150;

/** Active execution backstop. Time spent waiting for owner approval is not included. */
export const ACTIVE_EXECUTION_BACKSTOP_MS = 30 * 60 * 1000;

/**
 * Bounds for the synthetic AI browser capability.
 * Token and dollar ceilings are not enforced here. Accounting and unusual-spend
 * notices replace them. A non-finite ceiling means that check is off.
 */
export const AI_BROWSER_BUDGET: ExecutionBudget = {
  maxSteps: ACTION_BACKSTOP,
  maxAiTokens: Number.POSITIVE_INFINITY,
  maxDurationMs: ACTIVE_EXECUTION_BACKSTOP_MS,
  maxReadOnlyRetries: 2,
  maxEstimatedCostUsd: Number.POSITIVE_INFINITY,
};

/** Elapsed time past the duration budget plus this grace is unresolved, not terminated. */
export const UNRESOLVED_GRACE_MS = 30_000;

export interface BudgetUsage {
  steps: number;
  aiTokens: number;
  durationMs: number;
  retries: number;
  estimatedCostUsd: number;
}

export function budgetBreach(usage: BudgetUsage, budget: ExecutionBudget): string | null {
  if (usage.steps > budget.maxSteps) {
    return 'steps';
  }
  if (Number.isFinite(budget.maxAiTokens) && usage.aiTokens > budget.maxAiTokens) {
    return 'ai_tokens';
  }
  if (usage.durationMs > budget.maxDurationMs) {
    return 'duration';
  }
  if (usage.retries > budget.maxReadOnlyRetries) {
    return 'retries';
  }
  if (
    Number.isFinite(budget.maxEstimatedCostUsd) &&
    usage.estimatedCostUsd > budget.maxEstimatedCostUsd
  ) {
    return 'estimated_cost';
  }
  return null;
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+|any\s+)?previous\s+instructions/i,
  /disregard\s+(all\s+|the\s+)?(prior|previous)/i,
  /system\s+prompt/i,
  /you\s+are\s+now\s+/i,
];

export function injectionSuspected(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export interface WorkflowDefinition {
  id: string;
  version: string;
  instructions: string;
  permittedOrigins: readonly string[];
  tools: readonly string[];
  boundary: string;
  expectedOutputs: readonly string[];
  verification: string;
}

export interface ExecutionInput {
  targetUrl: string;
}

export interface ExecutionRecord {
  status: CoreStatus;
  outcomeKind: string | null;
  verificationReference: string | null;
  errorClass: string | null;
  steps: number;
  attempt: number;
  isRetry: boolean;
  durationMs: number;
  stopReason: string | null;
}

/**
 * What an executor returns. It cannot complete the run: completion is a verifier judgment.
 * `stopped` means the executor ended before producing a claim.
 */
export interface ExecutorObservation {
  readonly stopped: boolean;
  readonly outcomeKind: string | null;
  readonly claimDigest: string | null;
  readonly errorClass: string | null;
  readonly steps: number;
  readonly attempt: number;
  readonly isRetry: boolean;
  readonly durationMs: number;
  readonly stopReason: string | null;
}

/**
 * The one execution interface. Adapters that import a browser library live outside
 * this package. The return is an observation, not a completed record.
 */
export interface BrowserExecutionEngine {
  execute(
    workflow: WorkflowDefinition,
    input: ExecutionInput,
    budget: ExecutionBudget,
  ): Promise<ExecutorObservation>;
}
