export const CORE_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
  'outcome_uncertain',
] as const;

export type CoreStatus = (typeof CORE_STATUSES)[number];

export interface ExecutionBudget {
  maxSteps: number;
  maxAiTokens: number;
  maxDurationMs: number;
  maxReadOnlyRetries: number;
  maxEstimatedCostUsd: number;
}

export const MS_A_BUDGET: ExecutionBudget = {
  maxSteps: 20,
  maxAiTokens: 0,
  maxDurationMs: 120_000,
  maxReadOnlyRetries: 2,
  maxEstimatedCostUsd: 0.05,
};

export interface BudgetUsage {
  steps: number;
  aiTokens: number;
  durationMs: number;
  retries: number;
  estimatedCostUsd: number;
}

export function budgetBreach(usage: BudgetUsage, budget: ExecutionBudget): string | null {
  if (usage.steps > budget.maxSteps) return 'steps';
  if (usage.aiTokens > budget.maxAiTokens) return 'ai_tokens';
  if (usage.durationMs > budget.maxDurationMs) return 'duration';
  if (usage.retries > budget.maxReadOnlyRetries) return 'retries';
  if (usage.estimatedCostUsd > budget.maxEstimatedCostUsd) return 'estimated_cost';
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

export type MeasurementClass = 'provider_reported' | 'calculated' | 'estimated' | 'unavailable';

export interface ReportExecutionRow {
  status: CoreStatus;
  outcomeKind: string | null;
  errorClass: string | null;
  durationMs: number | null;
}

export interface ReportUsageRow {
  kind: string;
  quantity: number | null;
  costAmount: number | null;
  measurementClass: MeasurementClass;
}

export interface CoreReport {
  from: string;
  to: string;
  requests: number;
  executionsByStatus: Record<CoreStatus, number>;
  outcomes: Record<string, number>;
  errors: Record<string, number>;
  tokens: 'n/a';
  tokenDetail: 'n/a (deterministic)';
  cost: 'n/a' | { amount: number; label: 'calculated' };
  elapsedMs: number;
  measurementClasses: MeasurementClass[];
  missingDataCount: number;
}

function sortedCounts(keys: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const key of [...keys].sort()) {
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Same rules as packages/rocket-core buildCoreReport. Web does not depend on that package. */
export function buildCoreReport(input: {
  from: string;
  to: string;
  requests: number;
  executions: readonly ReportExecutionRow[];
  usage: readonly ReportUsageRow[];
}): CoreReport {
  const executionsByStatus: Record<CoreStatus, number> = {
    pending: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    outcome_uncertain: 0,
  };
  const outcomeKeys: string[] = [];
  const errorKeys: string[] = [];
  let elapsedMs = 0;
  for (const row of input.executions) {
    executionsByStatus[row.status] += 1;
    if (row.outcomeKind) outcomeKeys.push(row.outcomeKind);
    if (row.errorClass) errorKeys.push(row.errorClass);
    elapsedMs += row.durationMs ?? 0;
  }

  const classes = new Set<MeasurementClass>();
  let missingDataCount = 0;
  let calculated = 0;
  let sawCalculated = false;
  for (const row of input.usage) {
    classes.add(row.measurementClass);
    if (
      row.measurementClass === 'unavailable' ||
      (row.quantity === null && row.costAmount === null)
    ) {
      missingDataCount += 1;
    }
    if (row.measurementClass === 'calculated' && row.costAmount !== null) {
      sawCalculated = true;
      calculated += row.costAmount;
    }
  }

  return {
    from: input.from,
    to: input.to,
    requests: input.requests,
    executionsByStatus,
    outcomes: sortedCounts(outcomeKeys),
    errors: sortedCounts(errorKeys),
    tokens: 'n/a',
    tokenDetail: 'n/a (deterministic)',
    cost: sawCalculated ? { amount: calculated, label: 'calculated' } : 'n/a',
    elapsedMs,
    measurementClasses: [...classes].sort(),
    missingDataCount,
  };
}
