import {
  AI_BROWSER_BUDGET,
  budgetBreach,
  withinSpendLimits,
  type BudgetUsage,
  type ExecutionBudget,
  type SpendLimitConfig,
} from '@aicaa/rocket-core';

/** Local S2 runs are credential-free. No AI tokens and no positive spend. */
export const S2_BUDGET: ExecutionBudget = {
  ...AI_BROWSER_BUDGET,
  maxAiTokens: 0,
  maxEstimatedCostUsd: 0,
};

export interface SpendInput {
  readonly cost: string;
  readonly taskUsd: number;
  readonly organizationMonthUsd: number;
  readonly globalMonthUsd: number;
  readonly limits?: SpendLimitConfig;
}

/**
 * Zero is the only cost this deployment can approve.
 * A zero cost is still checked against the existing task and month ceilings.
 */
export function assertS2Spend(input: SpendInput): { ok: true } | { ok: false; reason: string } {
  if (input.cost !== '0') return { ok: false, reason: 'local-zero-budget' };
  const limits = withinSpendLimits({
    taskUsd: input.taskUsd,
    organizationMonthUsd: input.organizationMonthUsd,
    globalMonthUsd: input.globalMonthUsd,
    reservationUsd: 0,
    limits: input.limits,
  });
  if (!limits.ok) return { ok: false, reason: limits.reason };
  return { ok: true };
}

export function assertS2Budget(usage: BudgetUsage): { ok: true } | { ok: false; reason: string } {
  const breach = budgetBreach(usage, S2_BUDGET);
  if (breach) return { ok: false, reason: `budget_${breach}` };
  return { ok: true };
}
