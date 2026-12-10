/**
 * Spend limits are optional configuration (OD-3 amended).
 * Both are unset. Nothing in the default path enforces a dollar cap.
 * Set them through `limits` on `withinSpendLimits` or `parseSpendLimits`.
 */
export const TASK_LIMIT_USD: number | null = null;
export const MONTH_LIMIT_USD: number | null = null;

/** The action backstop replaced the fixed 25-step quota. */
export const MAX_AI_STEPS = 150;

export interface SpendLimitConfig {
  readonly taskLimitUsd: number | null;
  readonly monthLimitUsd: number | null;
}

export const SPEND_LIMITS_OFF: SpendLimitConfig = {
  taskLimitUsd: null,
  monthLimitUsd: null,
};

function parseLimit(value: string | null | undefined, reason: 'task_limit' | 'month_limit') {
  if (value === undefined || value === null || value.trim() === '')
    return { ok: true as const, limit: null };
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return { ok: false as const, reason };
  return { ok: true as const, limit: parsed };
}

/** Blank or omitted values stay off. A non-numeric value is refused rather than ignored. */
export function parseSpendLimits(values: {
  readonly taskLimitUsd?: string | null;
  readonly monthLimitUsd?: string | null;
}): { ok: true; limits: SpendLimitConfig } | { ok: false; reason: 'task_limit' | 'month_limit' } {
  const task = parseLimit(values.taskLimitUsd, 'task_limit');
  if (!task.ok) return task;
  const month = parseLimit(values.monthLimitUsd, 'month_limit');
  if (!month.ok) return month;
  return {
    ok: true,
    limits: { taskLimitUsd: task.limit, monthLimitUsd: month.limit },
  };
}

export const COMMITMENT_STATES = ['outstanding', 'settled', 'released', 'uncertain'] as const;
export type CommitmentState = (typeof COMMITMENT_STATES)[number];

export const CALL_CLASSES = ['classification', 'planning', 'retry', 'replan', 'resumed'] as const;
export type CallClass = (typeof CALL_CLASSES)[number];

export interface ModelPrice {
  readonly inputUsdPerToken: number;
  readonly outputUsdPerToken: number;
}

export function tokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 1;
  return Math.max(1, Math.ceil(chars / 4));
}

/**
 * Full input bound plus maximum output tokens at the configured price.
 * An unknown price fails closed (null).
 */
export function conservativeReservationUsd(input: {
  readonly promptChars: number;
  readonly maxOutputTokens: number;
  readonly price: ModelPrice | null;
}): number | null {
  if (!input.price) return null;
  if (
    !Number.isFinite(input.price.inputUsdPerToken) ||
    !Number.isFinite(input.price.outputUsdPerToken) ||
    input.price.inputUsdPerToken < 0 ||
    input.price.outputUsdPerToken < 0 ||
    !Number.isFinite(input.maxOutputTokens) ||
    input.maxOutputTokens < 0
  ) {
    return null;
  }
  const inputTokens = tokensFromChars(input.promptChars);
  return (
    inputTokens * input.price.inputUsdPerToken +
    input.maxOutputTokens * input.price.outputUsdPerToken
  );
}

export function calculatedCostUsd(input: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly price: ModelPrice;
}): number {
  return (
    input.inputTokens * input.price.inputUsdPerToken +
    input.outputTokens * input.price.outputUsdPerToken
  );
}

export interface CommitmentAmount {
  readonly state: CommitmentState | null;
  readonly amount: number | null;
}

/** Settled, outstanding, and uncertain each count once. Released rows do not. */
export function countedCommitmentUsd(rows: readonly CommitmentAmount[]): number {
  let total = 0;
  for (const row of rows) {
    if (row.state === 'released' || row.state === null) continue;
    if (row.state === 'outstanding' || row.state === 'settled' || row.state === 'uncertain') {
      total += row.amount ?? 0;
    }
  }
  return total;
}

export type LimitRefusal = 'task' | 'organization_month' | 'global_month';

export function withinSpendLimits(input: {
  readonly taskUsd: number;
  readonly organizationMonthUsd: number;
  readonly globalMonthUsd: number;
  readonly reservationUsd: number;
  readonly limits?: SpendLimitConfig;
}): { ok: true } | { ok: false; reason: LimitRefusal } {
  const limits = input.limits ?? { taskLimitUsd: TASK_LIMIT_USD, monthLimitUsd: MONTH_LIMIT_USD };
  const taskLimit = limits.taskLimitUsd;
  const monthLimit = limits.monthLimitUsd;
  if (taskLimit !== null && input.taskUsd + input.reservationUsd > taskLimit) {
    return { ok: false, reason: 'task' };
  }
  if (monthLimit !== null && input.organizationMonthUsd + input.reservationUsd > monthLimit) {
    return { ok: false, reason: 'organization_month' };
  }
  if (monthLimit !== null && input.globalMonthUsd + input.reservationUsd > monthLimit) {
    return { ok: false, reason: 'global_month' };
  }
  return { ok: true };
}

/** UTC calendar month containing `now`. */
export function utcMonthWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}
