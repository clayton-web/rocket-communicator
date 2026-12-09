import { describe, expect, it } from 'vitest';
import {
  PLANNER_SYSTEM_CONTENT,
  buildChatCompletionBody,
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

  it('aborts the fetch and ignores a response that arrives after the timeout', async () => {
    let sawAbort = false;
    const config = resolveOpenAiCompatibleTransportConfig(
      {
        apiKey: 'injected-not-a-key',
        model: 'gpt-6-luna',
        timeoutMs: 30,
        maxCompletionTokens: 512,
        omitTemperature: true,
        reasoningEffort: 'none',
        fetchImpl: (_url, init) =>
          new Promise((resolve) => {
            const signal = init?.signal;
            const finish = () => {
              sawAbort = Boolean(signal?.aborted);
              resolve(
                jsonResponse({
                  choices: [
                    { message: { content: '{"type":"finish","claim":"late-and-ignored"}' } },
                  ],
                  model: 'gpt-6-luna',
                  usage: { prompt_tokens: 9, completion_tokens: 9 },
                }),
              );
            };
            if (signal?.aborted) finish();
            else signal?.addEventListener('abort', finish, { once: true });
          }),
      },
      { maxTokens: 512, maxInputChars: 12_000, policyVersion: 'rocket-core-s2' },
    );
    await expect(
      completeOpenAiCompatibleJsonObject({
        config,
        systemContent: PLANNER_SYSTEM_CONTENT,
        userContent: 'plan',
      }),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT' });
    expect(sawAbort).toBe(true);
  });

  it('reserves at least the serialized gpt-6-luna request body', () => {
    const prompt = 'a'.repeat(12_000);
    const body = buildChatCompletionBody({
      model: 'gpt-6-luna',
      systemContent: PLANNER_SYSTEM_CONTENT,
      userContent: prompt,
      maxCompletionTokens: 512,
      omitTemperature: true,
      reasoningEffort: 'none',
    });
    const serialized = JSON.stringify(body);
    const total = Buffer.byteLength(serialized);
    const framing = total - 12_000;
    const systemBytes = Buffer.byteLength(PLANNER_SYSTEM_CONTENT);
    const structural = framing - systemBytes;
    expect(framing).toBe(230);
    expect(structural).toBeGreaterThanOrEqual(32);
    expect(total).toBe(12_230);
    expect(serialized.includes(prompt)).toBe(true);
    expect(body.temperature).toBeUndefined();
    expect(body.max_completion_tokens).toBe(512);
    expect(body.reasoning_effort).toBe('none');
  });
});
