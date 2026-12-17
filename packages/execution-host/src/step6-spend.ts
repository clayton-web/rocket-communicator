import type { SpendLimitConfig } from '@aicaa/rocket-core';

/** Supervised validation ceiling: default for both the per-task and the monthly limit. */
export const STEP6_VALIDATION_LIMIT_USD = 2.4;
/**
 * Output cap per call, reasoning tokens included. 1024 left a reasoning model
 * little room before the visible JSON reply. At gpt-6.2-sol rates the worst-case
 * reservation is about $0.043 per call, so the $2.40 ceiling still bounds a run.
 */
export const STEP6_DEFAULT_MAX_OUTPUT_TOKENS = 4096;
export const STEP6_DEFAULT_CONCURRENCY = 1;
export const STEP6_DEFAULT_ATTEMPTS = 1;

const MAX_OUTPUT_CAP = 8_192;
const MAX_CONCURRENCY = 3;
const MAX_ATTEMPTS = 4;
const MAX_LIMIT_USD = 1_000;

export interface Step6SpendConfig {
  readonly ok: true;
  readonly maxOutputTokens: number;
  /** The per-task limit (same as limits.taskLimitUsd). Kept for existing callers. */
  readonly limitUsd: number;
  readonly taskLimitUsd: number;
  readonly monthLimitUsd: number;
  readonly concurrency: number;
  readonly attempts: number;
  readonly limits: SpendLimitConfig;
}

export interface Step6SpendInvalid {
  readonly ok: false;
  readonly reason: 'max_output_tokens' | 'spend_limit' | 'concurrency' | 'attempts';
}

export function defaultStep6Spend(): Step6SpendConfig {
  return {
    ok: true,
    maxOutputTokens: STEP6_DEFAULT_MAX_OUTPUT_TOKENS,
    limitUsd: STEP6_VALIDATION_LIMIT_USD,
    taskLimitUsd: STEP6_VALIDATION_LIMIT_USD,
    monthLimitUsd: STEP6_VALIDATION_LIMIT_USD,
    concurrency: STEP6_DEFAULT_CONCURRENCY,
    attempts: STEP6_DEFAULT_ATTEMPTS,
    limits: {
      taskLimitUsd: STEP6_VALIDATION_LIMIT_USD,
      monthLimitUsd: STEP6_VALIDATION_LIMIT_USD,
    },
  };
}

function positiveInt(value: string | undefined, fallback: number, max: number): number | null {
  if (value === undefined || value.trim() === '') return fallback;
  if (!/^[1-9]\d*$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed > max) return null;
  return parsed;
}

/**
 * Limits come from the same worker environment as the planner flag.
 * A blank value keeps the supervised default. A malformed value refuses calls.
 */
export function readStep6SpendConfig(
  env: Readonly<Record<string, string | undefined>>,
): Step6SpendConfig | Step6SpendInvalid {
  const maxOutputTokens = positiveInt(
    env.ROCKET_STEP6_MAX_OUTPUT_TOKENS,
    STEP6_DEFAULT_MAX_OUTPUT_TOKENS,
    MAX_OUTPUT_CAP,
  );
  if (maxOutputTokens === null) return { ok: false, reason: 'max_output_tokens' };
  const concurrency = positiveInt(
    env.ROCKET_STEP6_CALL_CONCURRENCY,
    STEP6_DEFAULT_CONCURRENCY,
    MAX_CONCURRENCY,
  );
  if (concurrency === null) return { ok: false, reason: 'concurrency' };
  const attemptSource =
    env.ROCKET_STEP6_CALL_ATTEMPTS !== undefined && env.ROCKET_STEP6_CALL_ATTEMPTS.trim() !== ''
      ? env.ROCKET_STEP6_CALL_ATTEMPTS
      : env.ROCKET_STEP6_CALL_RETRIES;
  const attempts = positiveInt(attemptSource, STEP6_DEFAULT_ATTEMPTS, MAX_ATTEMPTS);
  if (attempts === null) return { ok: false, reason: 'attempts' };
  // Spend limits. Each specific variable wins for its own limit; otherwise the shared
  // ROCKET_STEP6_SPEND_LIMIT_USD applies; otherwise the supervised default (2.40).
  // A blank value counts as unset. Any non-blank malformed value refuses calls.
  const shared = limitUsd(env.ROCKET_STEP6_SPEND_LIMIT_USD);
  const task = limitUsd(env.ROCKET_STEP6_TASK_LIMIT_USD);
  const month = limitUsd(env.ROCKET_STEP6_MONTHLY_LIMIT_USD);
  if (shared === null || task === null || month === null) {
    return { ok: false, reason: 'spend_limit' };
  }
  const fallback = shared ?? STEP6_VALIDATION_LIMIT_USD;
  const taskLimitUsd = task ?? fallback;
  const monthLimitUsd = month ?? fallback;
  return {
    ok: true,
    maxOutputTokens,
    limitUsd: taskLimitUsd,
    taskLimitUsd,
    monthLimitUsd,
    concurrency,
    attempts,
    limits: { taskLimitUsd, monthLimitUsd },
  };
}

/** undefined = unset or blank; null = malformed (fail closed); otherwise the value. */
function limitUsd(raw: string | undefined): number | null | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const text = raw.trim();
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_LIMIT_USD) return null;
  return parsed;
}
