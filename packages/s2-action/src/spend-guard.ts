import {
  AI_BROWSER_BUDGET,
  budgetBreach,
  SPEND_LIMITS_OFF,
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
  readonly limits?: SpendLimitConfig | null;
}

/**
 * Blank values leave that ceiling off. A non-numeric or negative value fails closed.
 * Both blank means no limits are configured.
 */
export function spendLimitsFromValues(
  taskLimit: string | undefined,
  monthLimit: string | undefined,
): { ok: true; limits?: SpendLimitConfig } | { ok: false; reason: 'invalid-limit' } {
  const task = readLimit(taskLimit);
  const month = readLimit(monthLimit);
  if (task === 'invalid' || month === 'invalid') return { ok: false, reason: 'invalid-limit' };
  if (task === null && month === null) return { ok: true, limits: SPEND_LIMITS_OFF };
  return { ok: true, limits: { taskLimitUsd: task, monthLimitUsd: month } };
}

function readLimit(value: string | undefined): number | null | 'invalid' {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 'invalid';
  return parsed;
}

/**
 * Zero is the only cost this deployment can approve.
 * Missing or null limits refuse. A caller that intends no cap passes SPEND_LIMITS_OFF.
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
