/** OD-3 ceilings. These are limits, not targets. */
export const TASK_LIMIT_USD = 0.5;
export const MONTH_LIMIT_USD = 50;
export const MAX_AI_STEPS = 25;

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
}): { ok: true } | { ok: false; reason: LimitRefusal } {
  if (input.taskUsd + input.reservationUsd > TASK_LIMIT_USD) {
    return { ok: false, reason: 'task' };
  }
  if (input.organizationMonthUsd + input.reservationUsd > MONTH_LIMIT_USD) {
    return { ok: false, reason: 'organization_month' };
  }
  if (input.globalMonthUsd + input.reservationUsd > MONTH_LIMIT_USD) {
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
