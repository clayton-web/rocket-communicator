import { describe, expect, it } from 'vitest';
import {
  completeOpenAiCompatibleJsonObject,
  resolveOpenAiCompatibleTransportConfig,
} from '../src/providers/openai-compatible-transport.js';
import { completePlannerTransportRequest } from '../src/index.js';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const completion = {
  choices: [{ message: { content: '{"type":"finish","claim":"ok"}' } }],
  model: 'gpt-6-luna',
  usage: { prompt_tokens: 3, completion_tokens: 1 },
};

describe('S2 planner transport request shape', () => {
  it('keeps temperature and max_tokens when the new options are omitted', async () => {
    let body: Record<string, unknown> = {};
    const config = resolveOpenAiCompatibleTransportConfig(
      {
        apiKey: 'injected-not-a-key',
        model: 'gpt-4o-mini',
        fetchImpl: async (_url, init) => {
          body = JSON.parse(String(init?.body));
          return jsonResponse(completion);
        },
      },
      { maxTokens: 800, maxInputChars: 12_000, policyVersion: 'communicator' },
    );
    await completeOpenAiCompatibleJsonObject({
      config,
      systemContent: 'system',
      userContent: 'user',
    });
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(800);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('sends max_completion_tokens, omits temperature, and sets reasoning_effort for the planner', async () => {
    let body: Record<string, unknown> = {};
    let auth = '';
    const result = await completePlannerTransportRequest({
      apiKey: 'injected-not-a-key',
      model: 'gpt-6-luna',
      prompt: 'plan',
      timeoutMs: 1000,
      maxCompletionTokens: 512,
      omitTemperature: true,
      reasoningEffort: 'none',
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body));
        auth = String((init?.headers as Record<string, string>).Authorization);
        return jsonResponse(completion);
      },
    });
    expect(body.model).toBe('gpt-6-luna');
    expect(body.temperature).toBeUndefined();
    expect(body.max_tokens).toBeUndefined();
    expect(body.max_completion_tokens).toBe(512);
    expect(body.reasoning_effort).toBe('none');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(auth).toBe('Bearer injected-not-a-key');
    expect(result.model).toBe('gpt-6-luna');
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 1 });
  });
});
