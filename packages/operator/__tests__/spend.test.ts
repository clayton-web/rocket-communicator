import { describe, expect, it } from 'vitest';
import { AI_BROWSER_BUDGET, MONTH_LIMIT_USD, TASK_LIMIT_USD } from '@aicaa/rocket-core';
import { S2_BUDGET } from '@aicaa/s2-action';
import { createOperator } from '../src/index.js';
import { scriptedBrowser, startSession } from './support.js';

function shot(tokens: { input_tokens: number; output_tokens: number }, cost?: unknown) {
  return {
    output: [
      {
        type: 'computer_call',
        call_id: 'call_shot',
        status: 'completed',
        pending_safety_checks: [],
        actions: [{ type: 'screenshot' }],
      },
    ],
    usage: { ...tokens, ...(cost === undefined ? {} : { cost }) },
  };
}

describe('spend controls', () => {
  it('allows a zero-cost start at the $0.50 cap and refuses a balance past the cap', () => {
    const browser = scriptedBrowser();
    const keys = startSession('openai', browser, {
      taskUsd: 0,
      organizationMonthUsd: 0,
      globalMonthUsd: 0,
    });
    expect(keys.operator).toBeTruthy();
    const overTask = createOperator({
      provider: 'openai',
      browser: scriptedBrowser().browser,
      price: { inputUsdPerToken: 0, outputUsdPerToken: 0 },
      unsafeInProcessTestGate: true,
    });
    expect(
      overTask.start({
        task: 'Read the fixture page',
        permittedOrigins: ['https://fixture.test'],
        attribution: {
          requestId: 'req_1',
          capabilityId: 'synthetic-ai-browse',
          capabilityVersion: '1',
          organizationId: 'org_1',
          actorId: 'owner-1',
        },
        spend: { taskUsd: TASK_LIMIT_USD, organizationMonthUsd: 0, globalMonthUsd: 0 },
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n',
      }),
    ).toEqual({ ok: true });
    const overCap = createOperator({
      provider: 'openai',
      browser: scriptedBrowser().browser,
      price: { inputUsdPerToken: 0, outputUsdPerToken: 0 },
      unsafeInProcessTestGate: true,
    });
    expect(
      overCap.start({
        task: 'Read the fixture page',
        permittedOrigins: ['https://fixture.test'],
        attribution: {
          requestId: 'req_1',
          capabilityId: 'synthetic-ai-browse',
          capabilityVersion: '1',
          organizationId: 'org_1',
          actorId: 'owner-1',
        },
        spend: { taskUsd: TASK_LIMIT_USD + 0.01, organizationMonthUsd: 0, globalMonthUsd: 0 },
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n',
      }),
    ).toEqual({ ok: false, reason: 'task' });
    const overMonth = createOperator({
      provider: 'openai',
      browser: scriptedBrowser().browser,
      price: { inputUsdPerToken: 0, outputUsdPerToken: 0 },
      unsafeInProcessTestGate: true,
    });
    expect(
      overMonth.start({
        task: 'Read the fixture page',
        permittedOrigins: ['https://fixture.test'],
        attribution: {
          requestId: 'req_1',
          capabilityId: 'synthetic-ai-browse',
          capabilityVersion: '1',
          organizationId: 'org_1',
          actorId: 'owner-1',
        },
        spend: { taskUsd: 0, organizationMonthUsd: MONTH_LIMIT_USD + 0.01, globalMonthUsd: 0 },
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n',
      }),
    ).toEqual({ ok: false, reason: 'organization_month' });
  });

  it('accepts a task balance under the cap and refuses a reported non-zero cost', async () => {
    const under = startSession('openai', scriptedBrowser(), {
      taskUsd: TASK_LIMIT_USD - 0.01,
      organizationMonthUsd: 0,
      globalMonthUsd: 0,
    });
    const ok = await under.operator.step({ response: shot({ input_tokens: 0, output_tokens: 0 }) });
    expect(ok).toMatchObject({ ok: true, disposition: 'read_only' });
    const billed = startSession('openai');
    const refused = await billed.operator.step({
      response: shot({ input_tokens: 10, output_tokens: 2 }, 0.2),
    });
    expect(refused).toMatchObject({ ok: false, reason: 'local-zero-budget' });
    expect(billed.browser.performed).toEqual([]);
    expect(billed.browser.dispatched).toEqual([]);
    const usage = billed.operator.usage();
    expect(usage.ok).toBe(true);
    if (!usage.ok) return;
    expect(usage.report.inputTokens).toBe(0);
    expect(usage.report.costUsd).toBe(0);
  });

  it('stops at the step ceiling and the duration ceiling without a further action', async () => {
    const session = startSession('openai');
    for (let index = 0; index < S2_BUDGET.maxSteps; index += 1) {
      const result = await session.operator.step({
        response: shot({ input_tokens: 0, output_tokens: 0 }),
      });
      expect(result.ok).toBe(true);
    }
    const extra = await session.operator.step({
      response: shot({ input_tokens: 0, output_tokens: 0 }),
    });
    expect(extra).toMatchObject({ ok: false, reason: 'budget_steps' });
    expect(session.browser.performed).toHaveLength(S2_BUDGET.maxSteps);
    expect(session.browser.dispatched).toEqual([]);

    const slow = startSession('gemini');
    slow.advance(S2_BUDGET.maxDurationMs + 1);
    const timed = await slow.operator.step({
      response: {
        steps: [{ type: 'function_call', name: 'take_screenshot', arguments: {} }],
        usage: { total_input_tokens: 0, total_output_tokens: 0 },
      },
    });
    expect(timed).toMatchObject({ ok: false, reason: 'budget_duration' });
    expect(slow.browser.performed).toEqual([]);
  });

  it('refuses a token count above the recorded AI ceiling even at a zero price', async () => {
    const session = startSession('openai');
    const result = await session.operator.step({
      response: shot({
        input_tokens: AI_BROWSER_BUDGET.maxAiTokens,
        output_tokens: 1,
      }),
    });
    expect(result).toMatchObject({ ok: false, reason: 'budget_ai_tokens' });
    expect(session.browser.performed).toEqual([]);
    const usage = session.operator.usage();
    expect(usage.ok).toBe(true);
    if (!usage.ok) return;
    expect(usage.report.costUsd).toBe(0);
    expect(usage.report.inputTokens).toBe(0);
  });
});
