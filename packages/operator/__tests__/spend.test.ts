import { describe, expect, it } from 'vitest';
import { SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { S2_BUDGET } from '@aicaa/s2-action';
import { createOperator } from '../src/index.js';
import { scriptedBrowser, signPrepared, startSession } from './support.js';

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

const CONFIGURED = { taskLimitUsd: 0.5, monthLimitUsd: 50 };

describe('spend controls', () => {
  it('leaves dollar limits off unless a test configures them', () => {
    const open = startSession(
      'openai',
      scriptedBrowser(),
      {
        taskUsd: 25,
        organizationMonthUsd: 80,
        globalMonthUsd: 80,
      },
      SPEND_LIMITS_OFF,
    );
    expect(open.operator.usage().ok).toBe(true);
    const atCap = startSession(
      'openai',
      scriptedBrowser(),
      { taskUsd: 0.5, organizationMonthUsd: 0, globalMonthUsd: 0 },
      CONFIGURED,
    );
    expect(atCap.operator.usage().ok).toBe(true);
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
        spend: { taskUsd: 0.51, organizationMonthUsd: 0, globalMonthUsd: 0 },
        limits: CONFIGURED,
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
        spend: { taskUsd: 0, organizationMonthUsd: 50.01, globalMonthUsd: 0 },
        limits: CONFIGURED,
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n',
      }),
    ).toEqual({ ok: false, reason: 'organization_month' });
    const unset = startSession(
      'openai',
      scriptedBrowser(),
      {
        taskUsd: 0.51,
        organizationMonthUsd: 50.01,
        globalMonthUsd: 0,
      },
      SPEND_LIMITS_OFF,
    );
    expect(unset.operator.usage().ok).toBe(true);
  });

  it('accepts a task balance under a configured cap and refuses a reported non-zero cost', async () => {
    const under = startSession(
      'openai',
      scriptedBrowser(),
      {
        taskUsd: 0.49,
        organizationMonthUsd: 0,
        globalMonthUsd: 0,
      },
      CONFIGURED,
    );
    const ok = await under.operator.step({ response: shot({ input_tokens: 0, output_tokens: 0 }) });
    expect(ok).toMatchObject({ ok: true, disposition: 'read_only' });
    const billed = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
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
    const session = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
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

    const slow = startSession('gemini', undefined, undefined, SPEND_LIMITS_OFF);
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

  it('records a large token count instead of enforcing a token ceiling', async () => {
    const session = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    const result = await session.operator.step({
      response: shot({
        input_tokens: 5_000_000,
        output_tokens: 1,
      }),
    });
    expect(result.ok).toBe(true);
    expect(session.browser.performed).toHaveLength(1);
    const usage = session.operator.usage();
    expect(usage.ok).toBe(true);
    if (!usage.ok) return;
    expect(usage.report.costUsd).toBe(0);
    expect(usage.report.inputTokens).toBe(5_000_000);
    expect(usage.report.outputTokens).toBe(1);
    expect(usage.report.taskLimitUsd).toBeNull();
  });

  it('does not count owner-approval wait toward the active-execution backstop', async () => {
    const session = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    session.advance(S2_BUDGET.maxDurationMs - 1_000);
    const waiting = await session.operator.step({
      response: {
        output: [
          {
            type: 'computer_call',
            call_id: 'call_submit',
            status: 'completed',
            pending_safety_checks: [],
            actions: [{ type: 'click', button: 'left', x: 20, y: 20 }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    });
    expect(waiting).toMatchObject({ ok: true, disposition: 'awaiting_approval' });
    if (!waiting.ok || waiting.disposition !== 'awaiting_approval') return;
    session.advance(90_000);
    const approval = signPrepared(session.keys.privateKeyPem, waiting.prepared);
    const executed = await session.operator.step({ approval });
    expect(executed.ok).toBe(true);
    session.advance(2_000);
    const timed = await session.operator.step({
      response: shot({ input_tokens: 0, output_tokens: 0 }),
    });
    expect(timed).toMatchObject({ ok: false, reason: 'budget_duration' });
  });
});
