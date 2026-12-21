import { describe, expect, it } from 'vitest';
import {
  STEP6_VALIDATION_LIMIT_USD,
  defaultStep6Spend,
  readStep6SpendConfig,
} from '../src/step6-spend.js';

function limitsOf(env: Record<string, string | undefined>) {
  const config = readStep6SpendConfig(env);
  if (!config.ok) return config;
  return {
    ok: true as const,
    task: config.limits.taskLimitUsd,
    month: config.limits.monthLimitUsd,
    limitUsd: config.limitUsd,
  };
}

describe('Step 6 spend limits: separate per-task and monthly ceilings', () => {
  it('defaults both limits to 2.40 when nothing is set', () => {
    expect(STEP6_VALIDATION_LIMIT_USD).toBe(2.4);
    expect(limitsOf({})).toEqual({ ok: true, task: 2.4, month: 2.4, limitUsd: 2.4 });
    const d = defaultStep6Spend();
    expect(d.limits).toEqual({ taskLimitUsd: 2.4, monthLimitUsd: 2.4 });
    expect(d.taskLimitUsd).toBe(2.4);
    expect(d.monthLimitUsd).toBe(2.4);
  });

  it('keeps ROCKET_STEP6_SPEND_LIMIT_USD applying to both limits (backward compatible)', () => {
    expect(limitsOf({ ROCKET_STEP6_SPEND_LIMIT_USD: '5' })).toEqual({
      ok: true,
      task: 5,
      month: 5,
      limitUsd: 5,
    });
    expect(limitsOf({ ROCKET_STEP6_SPEND_LIMIT_USD: ' 1.25 ' })).toEqual({
      ok: true,
      task: 1.25,
      month: 1.25,
      limitUsd: 1.25,
    });
  });

  it('lets each specific variable override only its own limit', () => {
    expect(limitsOf({ ROCKET_STEP6_MONTHLY_LIMIT_USD: '40' })).toEqual({
      ok: true,
      task: 2.4,
      month: 40,
      limitUsd: 2.4,
    });
    expect(limitsOf({ ROCKET_STEP6_TASK_LIMIT_USD: '1' })).toEqual({
      ok: true,
      task: 1,
      month: 2.4,
      limitUsd: 1,
    });
  });

  it('activation shape: monthly 40 and task 2.4, even if the shared variable is set', () => {
    expect(
      limitsOf({ ROCKET_STEP6_MONTHLY_LIMIT_USD: '40', ROCKET_STEP6_TASK_LIMIT_USD: '2.4' }),
    ).toEqual({ ok: true, task: 2.4, month: 40, limitUsd: 2.4 });
    expect(
      limitsOf({
        ROCKET_STEP6_SPEND_LIMIT_USD: '7',
        ROCKET_STEP6_MONTHLY_LIMIT_USD: '40',
        ROCKET_STEP6_TASK_LIMIT_USD: '2.4',
      }),
    ).toEqual({ ok: true, task: 2.4, month: 40, limitUsd: 2.4 });
    expect(
      limitsOf({ ROCKET_STEP6_SPEND_LIMIT_USD: '7', ROCKET_STEP6_MONTHLY_LIMIT_USD: '40' }),
    ).toEqual({ ok: true, task: 7, month: 40, limitUsd: 7 });
    expect(
      limitsOf({ ROCKET_STEP6_SPEND_LIMIT_USD: '7', ROCKET_STEP6_TASK_LIMIT_USD: '2.4' }),
    ).toEqual({ ok: true, task: 2.4, month: 7, limitUsd: 2.4 });
  });

  it('treats blank values as unset', () => {
    expect(
      limitsOf({
        ROCKET_STEP6_SPEND_LIMIT_USD: '',
        ROCKET_STEP6_TASK_LIMIT_USD: '  ',
        ROCKET_STEP6_MONTHLY_LIMIT_USD: '',
      }),
    ).toEqual({ ok: true, task: 2.4, month: 2.4, limitUsd: 2.4 });
  });

  it.each([
    ['ROCKET_STEP6_SPEND_LIMIT_USD', 'abc'],
    ['ROCKET_STEP6_SPEND_LIMIT_USD', '0'],
    ['ROCKET_STEP6_SPEND_LIMIT_USD', '-1'],
    ['ROCKET_STEP6_SPEND_LIMIT_USD', '1001'],
    ['ROCKET_STEP6_SPEND_LIMIT_USD', 'Infinity'],
    ['ROCKET_STEP6_TASK_LIMIT_USD', 'abc'],
    ['ROCKET_STEP6_TASK_LIMIT_USD', '0'],
    ['ROCKET_STEP6_TASK_LIMIT_USD', 'NaN'],
    ['ROCKET_STEP6_MONTHLY_LIMIT_USD', 'forty'],
    ['ROCKET_STEP6_MONTHLY_LIMIT_USD', '-40'],
    ['ROCKET_STEP6_MONTHLY_LIMIT_USD', '1000.01'],
  ])('fails closed on invalid %s=%s', (name, value) => {
    expect(readStep6SpendConfig({ [name]: value })).toEqual({ ok: false, reason: 'spend_limit' });
  });

  it('fails closed on an invalid shared value even when both specific values are valid', () => {
    expect(
      readStep6SpendConfig({
        ROCKET_STEP6_SPEND_LIMIT_USD: 'oops',
        ROCKET_STEP6_TASK_LIMIT_USD: '2.4',
        ROCKET_STEP6_MONTHLY_LIMIT_USD: '40',
      }),
    ).toEqual({ ok: false, reason: 'spend_limit' });
  });
});
