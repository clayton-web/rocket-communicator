import { describe, expect, it } from 'vitest';
import { SPEND_LIMITS_OFF, type ProgressSignals } from '@aicaa/rocket-core';
import { startSession } from './support.js';

function click() {
  return {
    output: [
      {
        type: 'computer_call',
        call_id: 'call_click',
        status: 'completed',
        pending_safety_checks: [],
        actions: [{ type: 'click', button: 'left', x: 10, y: 15 }],
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1 },
  };
}

const page: ProgressSignals = {
  url: 'https://fixture.test/page',
  domText: 'same',
  networkResponseIds: [],
  extractedData: null,
  statedSubGoal: 'read',
  pendingNetwork: false,
  loadingIndicator: false,
  explicitWait: false,
};

describe('operator no-progress signals', () => {
  it('keeps going on a slow page and stops a click loop whose only change is the sub-goal', async () => {
    const slow = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    for (let index = 0; index < 9; index += 1) {
      const result = await slow.operator.step({
        response: click(),
        signals: {
          ...page,
          loadingIndicator: true,
          pendingNetwork: true,
          statedSubGoal: `wait-${index}`,
        },
      });
      expect(result.ok).toBe(true);
    }
    expect(slow.browser.performed).toHaveLength(9);

    const loop = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    const first = await loop.operator.step({
      response: click(),
      signals: { ...page, url: 'https://fixture.test/moved' },
    });
    expect(first.ok).toBe(true);
    let stopped = false;
    for (let index = 0; index < 3; index += 1) {
      const result = await loop.operator.step({
        response: click(),
        signals: { ...page, url: 'https://fixture.test/moved', statedSubGoal: `goal-${index}` },
      });
      if (!result.ok) {
        expect(result.reason).toBe('repeated_action');
        stopped = true;
        break;
      }
    }
    expect(stopped).toBe(true);
    expect(loop.browser.performed).toHaveLength(4);

    const batch = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    const three = {
      output: [0, 1, 2].map((index) => ({
        type: 'computer_call',
        call_id: `call_${index}`,
        status: 'completed',
        pending_safety_checks: [],
        actions: [{ type: 'click', button: 'left', x: 10, y: 15 }],
      })),
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    const moved = await batch.operator.step({
      response: three,
      signals: { ...page, url: 'https://fixture.test/page/2', domText: 'next page' },
    });
    expect(moved.ok).toBe(true);
    expect(batch.browser.performed).toHaveLength(3);
    const flat = startSession('openai', undefined, undefined, SPEND_LIMITS_OFF);
    expect((await flat.operator.step({ response: click(), signals: page })).ok).toBe(true);
    const stalled = await flat.operator.step({ response: three, signals: page });
    expect(stalled).toMatchObject({ ok: false, reason: 'repeated_action' });
    const again = await loop.operator.step({ response: click(), signals: page });
    expect(again).toMatchObject({ ok: false, reason: 'stopped' });
  });
});
