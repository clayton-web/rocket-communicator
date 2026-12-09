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
 * OD-3 limits for the synthetic AI browser capability.
 * The dollar caps are enforced again as spend commitments before each provider call.
 */
export const AI_BROWSER_BUDGET: ExecutionBudget = {
  maxSteps: 25,
  maxAiTokens: 200_000,
  maxDurationMs: 120_000,
  maxReadOnlyRetries: 2,
  maxEstimatedCostUsd: 0.5,
};

/** Elapsed time past the duration budget plus this grace is unresolved, not terminated. */
export const UNRESOLVED_GRACE_MS = 30_000;

/** Active time still available. Approval waiting is not part of `elapsedActiveMs`. */
export function remainingActiveMs(input: {
  readonly elapsedActiveMs: number;
  readonly maxDurationMs: number;
}): number {
  if (!Number.isFinite(input.elapsedActiveMs) || !Number.isFinite(input.maxDurationMs)) return 0;
  return Math.max(0, input.maxDurationMs - Math.max(0, input.elapsedActiveMs));
}

/**
 * The 150 s watchdog on active execution time, not on approval waiting.
 * It fires when active time exceeds the task budget plus the 30 s grace.
 */
export function activeTimeUnresolved(input: {
  readonly activeMs: number;
  readonly maxDurationMs: number;
}): boolean {
  if (!Number.isFinite(input.activeMs) || input.activeMs < 0) return false;
  return input.activeMs > input.maxDurationMs + UNRESOLVED_GRACE_MS;
}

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
  if (usage.aiTokens > budget.maxAiTokens) {
    return 'ai_tokens';
  }
  if (usage.durationMs > budget.maxDurationMs) {
    return 'duration';
  }
  if (usage.retries > budget.maxReadOnlyRetries) {
    return 'retries';
  }
  if (usage.estimatedCostUsd > budget.maxEstimatedCostUsd) {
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
