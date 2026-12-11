import { describe, expect, it } from 'vitest';
import { SPEND_LIMITS_OFF, TASK_LIMIT_USD } from '@aicaa/rocket-core';
import anthropicFixture from './fixtures/anthropic-browser.json';
import geminiFixture from './fixtures/gemini-interactions.json';
import grokFixture from './fixtures/grok-tools.json';
import openaiFixture from './fixtures/openai-readonly.json';
import { scriptedBrowser, signPrepared, startSession } from './support.js';

describe('operator session', () => {
  it('runs a recorded read-only batch in the browser and does not dispatch', async () => {
    const cases = [
      ['openai', openaiFixture],
      ['anthropic', anthropicFixture],
      ['gemini', geminiFixture],
      ['grok', grokFixture],
    ] as const;
    for (const [provider, fixture] of cases) {
      const session = startSession(provider, scriptedBrowser(), undefined, SPEND_LIMITS_OFF);
      const result = await session.operator.step({ response: fixture });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.disposition).toBe('read_only');
      expect(session.browser.dispatched).toEqual([]);
      expect(session.browser.performed.map((action) => action.kind)).toEqual(
        provider === 'openai'
          ? ['click', 'type', 'scroll', 'key', 'screenshot']
          : ['navigate', 'click', 'type', 'scroll', 'key', 'screenshot'],
      );
    }
  });

  it('accounts reported tokens at zero cost with no task cap configured', async () => {
    const session = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    await session.operator.step({ response: openaiFixture });
    const usage = session.operator.usage();
    expect(usage.ok).toBe(true);
    if (!usage.ok) return;
    expect(usage.report.inputTokens).toBe(11);
    expect(usage.report.outputTokens).toBe(4);
    expect(usage.report.costUsd).toBe(0);
    expect(usage.report.taskLimitUsd).toBe(TASK_LIMIT_USD);
    expect(usage.report.taskLimitUsd).toBeNull();
    expect(usage.report.browserTimeSource).toBe('estimated');
    expect(usage.report.tokenSource).toBe('reported');
    expect(usage.report.rows.map((row) => row.kind)).toEqual([
      'browser_seconds',
      'steps',
      'tokens',
      'cost',
    ]);
    expect(usage.report.rows[2]).toMatchObject({ quantity: null, measurementClass: 'unavailable' });
    expect(usage.report.rows[3]).toMatchObject({
      costAmount: null,
      measurementClass: 'unavailable',
    });
  });

  it('keeps page text and request bodies out of the checkpoint', async () => {
    const session = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    await session.operator.step({ response: openaiFixture });
    const checkpoint = session.operator.checkpoint();
    expect(checkpoint.ok).toBe(true);
    if (!checkpoint.ok) return;
    const encoded = JSON.stringify(checkpoint.checkpoint);
    expect(encoded).not.toContain('penguin');
    expect(encoded).not.toContain('approved-body');
    expect(checkpoint.checkpoint.actions.every((note) => note.disposition === 'read_only')).toBe(
      true,
    );
  });

  it('prepares a consequential click and dispatches it once after the owner signs', async () => {
    const session = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    const waiting = await session.operator.step({
      response: {
        output: [
          {
            type: 'computer_call',
            call_id: 'call_submit',
            status: 'completed',
            pending_safety_checks: [],
            actions: [
              { type: 'screenshot' },
              { type: 'click', button: 'left', x: 20, y: 20 },
              { type: 'screenshot' },
            ],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    });
    expect(waiting).toMatchObject({ ok: true, disposition: 'awaiting_approval' });
    expect(session.browser.performed.map((action) => action.kind)).toEqual(['screenshot']);
    expect(session.browser.dispatched).toEqual([]);
    if (!waiting.ok || waiting.disposition !== 'awaiting_approval') return;
    const approval = signPrepared(session.keys.privateKeyPem, waiting.prepared);
    const executed = await session.operator.step({ approval });
    expect(executed).toMatchObject({
      ok: true,
      disposition: 'unverified',
      id: waiting.prepared.id,
    });
    expect(session.browser.dispatched).toEqual(['field=approved-body']);
    const replay = await session.operator.step({ approval });
    expect(replay).toMatchObject({ ok: false, reason: 'no-ticket' });
    expect(session.browser.dispatched).toEqual(['field=approved-body']);
    expect(session.browser.performed).toHaveLength(1);
  });

  it('treats Gemini type_text_at as a submit when press_enter is omitted', async () => {
    const session = startSession('gemini', undefined, undefined, SPEND_LIMITS_OFF);
    const waiting = await session.operator.step({
      response: {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: 'type_text_at',
                    args: { x: 400, y: 250, text: 'penguin' },
                  },
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 },
      },
    });
    expect(waiting).toMatchObject({ ok: true, disposition: 'awaiting_approval' });
    expect(session.browser.performed).toEqual([]);
    expect(session.browser.dispatched).toEqual([]);
    const typed = startSession('gemini', undefined, undefined, SPEND_LIMITS_OFF);
    const readOnly = await typed.operator.step({
      response: {
        steps: [
          {
            type: 'function_call',
            name: 'type_text_at',
            arguments: { x: 10, y: 10, text: 'penguin', press_enter: false },
          },
        ],
        usage: { total_input_tokens: 1, total_output_tokens: 1 },
      },
    });
    expect(readOnly).toMatchObject({ ok: true, disposition: 'read_only' });
    expect(typed.browser.performed.map((action) => action.kind)).toEqual(['type']);
    expect(typed.browser.dispatched).toEqual([]);
  });
});
