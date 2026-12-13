import type { SpendLimitConfig } from '@aicaa/rocket-core';

/** Supervised validation ceiling. A worker.env value may replace it. */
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
  readonly limitUsd: number;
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
  const rawLimit = env.ROCKET_STEP6_SPEND_LIMIT_USD;
  let limitUsd = STEP6_VALIDATION_LIMIT_USD;
  if (rawLimit !== undefined && rawLimit.trim() !== '') {
    const parsed = Number(rawLimit.trim());
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_LIMIT_USD) {
      return { ok: false, reason: 'spend_limit' };
    }
    limitUsd = parsed;
  }
  return {
    ok: true,
    maxOutputTokens,
    limitUsd,
    concurrency,
    attempts,
    limits: { taskLimitUsd: limitUsd, monthLimitUsd: limitUsd },
  };
}
