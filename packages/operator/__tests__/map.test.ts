import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROK_COMPUTER_TOOLS, parseComputerResponse } from '../src/index.js';
import anthropicFixture from './fixtures/anthropic-browser.json';
import geminiFixture from './fixtures/gemini-interactions.json';
import grokFixture from './fixtures/grok-tools.json';
import openaiFixture from './fixtures/openai-readonly.json';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('provider wire fixtures', () => {
  it('maps an OpenAI Responses computer_call onto the common actions', () => {
    const parsed = parseComputerResponse('openai', openaiFixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.actions.map((action) => action.kind)).toEqual([
      'click',
      'type',
      'scroll',
      'key',
      'screenshot',
    ]);
    expect(parsed.usage).toEqual({ inputTokens: 11, outputTokens: 4, reportedCost: null });
    const click = parsed.actions[0];
    if (click?.kind !== 'click' || click.target.kind !== 'point') throw new Error('click');
    expect(click.target).toMatchObject({ x: 10, y: 15, space: 'pixels' });
    expect(click.clicks).toBe(1);
  });

  it('maps Anthropic computer and browser toolsets, including a ref click', () => {
    const parsed = parseComputerResponse('anthropic', anthropicFixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.actions.map((action) => action.kind)).toEqual([
      'navigate',
      'click',
      'type',
      'scroll',
      'key',
      'screenshot',
    ]);
    const ref = parseComputerResponse('anthropic', {
      type: 'message',
      role: 'assistant',
      usage: { input_tokens: 1, output_tokens: 1 },
      content: [
        {
          type: 'tool_use',
          name: 'left_click',
          toolset_name: 'browser',
          input: { target: { type: 'ref', ref: 'ref_2' } },
        },
      ],
    });
    expect(ref.ok).toBe(true);
    if (!ref.ok || ref.actions[0]?.kind !== 'click') return;
    expect(ref.actions[0].target).toEqual({ kind: 'ref', ref: 'ref_2' });
  });

  it('maps Gemini Interactions steps and keeps the 0–999 grid', () => {
    const parsed = parseComputerResponse('gemini', geminiFixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.actions.map((action) => action.kind)).toEqual([
      'navigate',
      'click',
      'type',
      'scroll',
      'key',
      'screenshot',
    ]);
    const click = parsed.actions[1];
    if (click?.kind !== 'click' || click.target.kind !== 'point') throw new Error('click');
    expect(click.target.space).toBe('normalized-1000');
    const legacy = parseComputerResponse('gemini', {
      candidates: [
        {
          content: {
            parts: [{ functionCall: { name: 'click_at', args: { x: 500, y: 300 } } }],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 },
    });
    expect(legacy.ok).toBe(true);
    if (
      !legacy.ok ||
      legacy.actions[0]?.kind !== 'click' ||
      legacy.actions[0].target.kind !== 'point'
    ) {
      return;
    }
    expect(legacy.actions[0].target).toMatchObject({ x: 500, y: 300, space: 'normalized-1000' });
  });

  it('maps Grok function-tool calls from JSON argument strings', () => {
    const parsed = parseComputerResponse('grok', grokFixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.actions.map((action) => action.kind)).toEqual([
      'navigate',
      'click',
      'type',
      'scroll',
      'key',
      'screenshot',
    ]);
    expect(GROK_COMPUTER_TOOLS.map((tool) => tool.function.name)).toEqual([
      'computer_click',
      'computer_type',
      'computer_scroll',
      'computer_key',
      'computer_navigate',
      'computer_screenshot',
    ]);
  });

  it('reads the fixture files as recorded JSON, not as constructed objects only', () => {
    const raw = readFileSync(path.join(here, 'fixtures/openai-readonly.json'), 'utf8');
    expect(raw).toContain('"type": "computer_call"');
    expect(parseComputerResponse('openai', JSON.parse(raw)).ok).toBe(true);
  });

  it('rejects an OpenAI navigate action because that tool does not have one', () => {
    const parsed = parseComputerResponse('openai', {
      output: [
        {
          type: 'computer_call',
          call_id: 'call_nav',
          status: 'completed',
          pending_safety_checks: [],
          actions: [{ type: 'navigate', url: 'https://fixture.test/docs' }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    expect(parsed).toEqual({ ok: false, reason: 'AI_UNSUPPORTED_RESPONSE' });
  });

  it('maps an OpenAI double click to two clicks and rejects a mismatched token total', () => {
    const parsed = parseComputerResponse('openai', {
      output: [
        {
          type: 'computer_call',
          call_id: 'call_dbl',
          status: 'completed',
          pending_safety_checks: [],
          action: { type: 'double_click', x: 4, y: 5 },
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.actions[0]?.kind !== 'click') return;
    expect(parsed.actions[0].clicks).toBe(2);
    const mismatch = parseComputerResponse('grok', {
      ...grokFixture,
      usage: { prompt_tokens: 9, completion_tokens: 5, total_tokens: 99 },
    });
    expect(mismatch).toEqual({ ok: false, reason: 'AI_INVALID_OUTPUT' });
  });
});
