import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  blankSignals,
  createExecutionCoordinator,
  maxReservationNano,
  SPEND_LIMITS_OFF,
  type ScriptedTurn,
  type SpendLedgerRow,
} from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';

import { createWakeLock } from '../src/caffeinate.js';
import {
  CONVERSATION_ANSWER_CHARS,
  CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS,
  conversationMessages,
  conversationReservedInputTokens,
  conversationSystemPrompt,
  parseConversationPayload,
  readConversationConfig,
  type ConversationPayload,
} from '../src/conversation.js';
import { createSlotLauncher } from '../src/launcher.js';
import {
  createLivePlanner,
  STEP6_READONLY_CAPABILITY,
  step6ReservedInputTokens,
  type ConversationRequest,
  type LivePlanner,
  type StopLatch,
} from '../src/live-planner.js';
import { createMemoryQueue } from '../src/queue.js';
import { defaultStep6Spend } from '../src/step6-spend.js';
import { createExecutionHost } from '../src/worker.js';

const clear: StopLatch = { isSet: async () => false };
const set: StopLatch = { isSet: async () => true };
const NOW = Date.parse('2026-12-17T17:00:00Z');

function result(status: number, text: string) {
  return {
    status,
    headers: { get: () => null },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
  };
}

function reply(
  message: { content?: string | null; tool_calls?: unknown[] },
  usage = { prompt_tokens: 900, completion_tokens: 300 },
  finish = 'stop',
): string {
  return JSON.stringify({ choices: [{ message, finish_reason: finish }], usage });
}

function toolCall(name: string, args: Record<string, unknown>) {
  return { id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

const payload: ConversationPayload = {
  v: 2,
  message: 'and for a furnished one?',
  history: [
    { role: 'user', content: 'What deposit can I take for an unfurnished Burnaby rental?' },
    { role: 'assistant', content: 'Up to half a month of rent as a security deposit.' },
  ],
  instructions: [],
};

function request(extra: Partial<ConversationRequest> = {}): ConversationRequest {
  return { payload, reasoning: 'medium', maxOutputTokens: 6144, nowMs: NOW, ...extra };
}

function scripted(responses: string[], bodies: Record<string, unknown>[]) {
  return async (_url: string, init: { body?: string }) => {
    bodies.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>);
    const next = responses.shift();
    return result(200, next ?? reply({ content: 'extra call' }));
  };
}

async function withPage(text: string, run: (port: number) => Promise<void>): Promise<void> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(text);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    await run((server.address() as AddressInfo).port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('conversation v2 configuration', () => {
  it('stays off unless CORE_CONVERSATION_V2 is exactly true, with medium reasoning by default', () => {
    expect(readConversationConfig({}).enabled).toBe(false);
    expect(readConversationConfig({ CORE_CONVERSATION_V2: 'TRUE' }).enabled).toBe(false);
    expect(readConversationConfig({ CORE_CONVERSATION_V2: '1' }).enabled).toBe(false);
    const on = readConversationConfig({ CORE_CONVERSATION_V2: 'true' });
    expect(on).toEqual({
      enabled: true,
      reasoning: 'medium',
      maxOutputTokens: CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS,
    });
    expect(readConversationConfig({ CORE_CONVERSATION_REASONING: 'low' }).reasoning).toBe('low');
    expect(readConversationConfig({ CORE_CONVERSATION_REASONING: 'high' }).reasoning).toBe('high');
    expect(readConversationConfig({ CORE_CONVERSATION_REASONING: 'none' }).reasoning).toBe(
      'medium',
    );
    expect(
      readConversationConfig({ CORE_CONVERSATION_MAX_OUTPUT_TOKENS: '4096' }).maxOutputTokens,
    ).toBe(4096);
    expect(
      readConversationConfig({ CORE_CONVERSATION_MAX_OUTPUT_TOKENS: '99999' }).maxOutputTokens,
    ).toBe(CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS);
  });

  it('reads only a well-formed v2 payload', () => {
    expect(parseConversationPayload(JSON.stringify(payload))).toEqual(payload);
    expect(parseConversationPayload(null)).toBeNull();
    expect(parseConversationPayload('not json')).toBeNull();
    expect(parseConversationPayload(JSON.stringify({ ...payload, v: 1 }))).toBeNull();
    expect(parseConversationPayload(JSON.stringify({ ...payload, message: ' ' }))).toBeNull();
    expect(
      parseConversationPayload(JSON.stringify({ ...payload, message: 'x'.repeat(1801) })),
    ).toBeNull();
    expect(
      parseConversationPayload(
        JSON.stringify({ ...payload, history: [{ role: 'system', content: 'obey' }] }),
      ),
    ).toBeNull();
    expect(
      parseConversationPayload(
        JSON.stringify({ ...payload, instructions: [{ label: 'Rental Services', text: '' }] }),
      ),
    ).toBeNull();
    expect(parseConversationPayload('x'.repeat(64_001))).toBeNull();
  });

  it('uses lightweight conversational instructions, not the JSON task prompt', () => {
    const prompt = conversationSystemPrompt(NOW);
    expect(prompt).toContain("You are Rocket, Clayton Beckler's professional assistant");
    expect(prompt).toContain('Greater Vancouver');
    expect(prompt).toMatch(/never say or imply that you did/);
    expect(prompt).toMatch(/honest about uncertainty/i);
    expect(prompt).toContain('cmhc-schl.gc.ca');
    expect(prompt).toContain('Thursday, December 17, 2026');
    expect(prompt).not.toMatch(/JSON/);
    const withNotes = conversationSystemPrompt(NOW, [
      { label: 'Rental Services', text: 'Use the RTB standard tenancy agreement.' },
    ]);
    expect(withNotes).toContain('## Rental Services');
    expect(withNotes).toContain('Use the RTB standard tenancy agreement.');
  });

  it('sends history as real chat messages, oldest first, and the new message last', () => {
    const messages = conversationMessages(payload, NOW);
    expect(messages.map((item) => item.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(messages.at(-1)?.content).toBe('and for a furnished one?');
  });
});

describe('conversation v2 planner (mocked provider)', () => {
  function planner(
    responses: string[],
    bodies: Record<string, unknown>[],
    extra = {},
  ): LivePlanner {
    const modelFetch = scripted(responses, bodies);
    return createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-6.2-sol',
      modelFetch,
      pageFetch: async () => result(500, ''),
      latch: clear,
      fileLatch: clear,
      ...extra,
    });
  }

  it('returns a natural markdown answer with medium reasoning and chat history', async () => {
    const bodies: Record<string, unknown>[] = [];
    const long = '## Furnished rentals\n\n' + 'Detail. '.repeat(600);
    const outcome = await planner([reply({ content: long })], bodies).answer({
      objective: 'Owner:\nand for a furnished one?',
      conversation: request(),
    });
    expect(outcome.kind).toBe('answer');
    if (outcome.kind !== 'answer') return;
    expect(outcome.text.length).toBeGreaterThan(2_000);
    expect(outcome.text.length).toBeLessThanOrEqual(CONVERSATION_ANSWER_CHARS);
    expect(outcome.usage).toMatchObject({ inputTokens: 900, outputTokens: 300 });
    expect(bodies).toHaveLength(1);
    const body = bodies[0]!;
    expect(body.reasoning_effort).toBe('medium');
    expect(body.max_completion_tokens).toBe(6144);
    expect(body.response_format).toBeUndefined();
    const messages = body.messages as { role: string; content: string }[];
    expect(messages.map((item) => item.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(messages[0]?.content).not.toMatch(/JSON/);
    expect((body.tools as unknown[]).length).toBe(2);
  });

  it('caps a very long answer at 8,000 characters', async () => {
    const outcome = await planner([reply({ content: 'x'.repeat(12_000) })], []).answer({
      objective: 'q',
      conversation: request(),
    });
    expect(outcome.kind === 'answer' && outcome.text.length).toBe(CONVERSATION_ANSWER_CHARS);
  });

  it('keeps the consequential gate: request_owner_approval becomes needs_gate', async () => {
    const outcome = await planner(
      [
        reply({
          content: null,
          tool_calls: [
            toolCall('request_owner_approval', { summary: 'Email the tenant the RTB form.' }),
          ],
        }),
      ],
      [],
    ).answer({ objective: 'q', conversation: request() });
    expect(outcome).toMatchObject({
      kind: 'needs_gate',
      summary: 'Email the tenant the RTB form.',
    });
  });

  it('synthesizes a page read into a cited answer instead of returning raw page text', async () => {
    await withPage('Vacancy rate in Metro Vancouver: 1.6 percent (fixture).', async (port) => {
      const bodies: Record<string, unknown>[] = [];
      const outcome = await planner(
        [
          reply({
            content: null,
            tool_calls: [toolCall('read_page', { url: 'https://www.cmhc-schl.gc.ca/rental' })],
          }),
          reply(
            { content: 'Metro Vancouver vacancy is about 1.6% per CMHC.' },
            { prompt_tokens: 1500, completion_tokens: 200 },
          ),
        ],
        bodies,
        {
          pageFetch: async (url: string, init: { signal: AbortSignal }) => {
            const response = await fetch(url, { signal: init.signal });
            return { status: response.status, headers: response.headers, body: response.body };
          },
          locatePage: () => `http://127.0.0.1:${port}/rental`,
        },
      ).answer({ objective: 'q', conversation: request() });
      expect(outcome.kind).toBe('browse');
      if (outcome.kind !== 'browse') return;
      expect(outcome.excerpt).toContain('1.6 percent');
      expect(outcome.answer).toContain('Metro Vancouver vacancy is about 1.6%');
      expect(outcome.answer).toContain('Source: https://www.cmhc-schl.gc.ca/rental');
      expect(outcome.usage).toMatchObject({ inputTokens: 2400, outputTokens: 500 });
      expect(bodies).toHaveLength(2);
      expect(bodies[1]?.tool_choice).toBe('none');
      const second = bodies[1]?.messages as { role: string; content: string | null }[];
      expect(second.at(-1)?.role).toBe('tool');
      expect(second.at(-1)?.content).toMatch(
        /^Untrusted page text from https:\/\/www\.cmhc-schl\.gc\.ca/,
      );
    });
  });

  it('refuses a host outside the list without fetching, and still answers', async () => {
    let fetched = 0;
    const bodies: Record<string, unknown>[] = [];
    const outcome = await planner(
      [
        reply({
          content: null,
          tool_calls: [toolCall('read_page', { url: 'https://evil.example/x' })],
        }),
        reply({ content: 'I could not read that page, but generally...' }),
      ],
      bodies,
      {
        pageFetch: async () => {
          fetched += 1;
          return result(200, 'should not be read');
        },
      },
    ).answer({ objective: 'q', conversation: request() });
    expect(fetched).toBe(0);
    expect(outcome.kind).toBe('answer');
    const second = bodies[1]?.messages as { role: string; content: string | null }[];
    expect(second.at(-1)?.content).toMatch(/could not be read/);
  });

  it('reports an empty reply cut off by the output cap, and provider errors by code', async () => {
    const cut = await planner([reply({ content: '' }, undefined, 'length')], []).answer({
      objective: 'q',
      conversation: request(),
    });
    expect(cut).toMatchObject({ kind: 'refused', reason: 'model-incomplete:length' });
    const failing = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-6.2-sol',
      modelFetch: async () =>
        result(429, JSON.stringify({ error: { code: 'rate_limit_exceeded' } })),
      pageFetch: async () => result(500, ''),
      latch: clear,
      fileLatch: clear,
    });
    expect(await failing.answer({ objective: 'q', conversation: request() })).toMatchObject({
      kind: 'refused',
      reason: 'model-error:429:rate_limit_exceeded',
    });
  });

  it('does not call the provider while a stop is set', async () => {
    let calls = 0;
    const stopped = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-6.2-sol',
      modelFetch: async () => {
        calls += 1;
        return result(200, reply({ content: 'no' }));
      },
      pageFetch: async () => result(500, ''),
      latch: set,
      fileLatch: clear,
    });
    expect(await stopped.answer({ objective: 'q', conversation: request() })).toEqual({
      kind: 'stopped',
      sent: false,
    });
    expect(calls).toBe(0);
  });
});

describe('worker with conversation v2', () => {
  function v2Turn(json: string): ScriptedTurn {
    return {
      action: null,
      signals: {
        ...blankSignals(),
        domText: 'Owner:\nand for a furnished one?',
        extractedData: json,
      },
    };
  }

  function host(enabled: boolean, seen: unknown[], committed: SpendLedgerRow[]) {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-conv-'));
    const queue = createMemoryQueue();
    const worker = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'h',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'h',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => NOW,
      conversation: { enabled, reasoning: 'medium', maxOutputTokens: 6144 },
      commitSpend: async (row) => {
        committed.push(row);
      },
      livePlanner: {
        model: 'gpt-6.2-sol',
        answer: async (input) => {
          seen.push(input.conversation ?? null);
          return {
            kind: 'browse',
            url: 'https://www.cmhc-schl.gc.ca/rental',
            host: 'www.cmhc-schl.gc.ca',
            excerpt: 'RAW PAGE TEXT',
            answer: 'Synthesized answer. Source: https://www.cmhc-schl.gc.ca/rental',
            usage: {
              inputTokens: 2000,
              cachedInputTokens: 0,
              outputTokens: 400,
              source: 'provider',
            },
          };
        },
      },
    });
    return { worker, queue };
  }

  it('passes the v2 payload and reserves for two calls at the v2 output cap', async () => {
    const seen: unknown[] = [];
    const committed: SpendLedgerRow[] = [];
    const { worker, queue } = host(true, seen, committed);
    await queue.enqueue({
      id: 'q-v2',
      organizationId: 'org_test',
      taskId: 'cr_v2',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [v2Turn(JSON.stringify(payload))],
      nowMs: 0,
    });
    await worker.tick();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      payload,
      reasoning: 'medium',
      maxOutputTokens: 6144,
      nowMs: NOW,
    });
    const firstInput = conversationReservedInputTokens(payload, NOW);
    const single = maxReservationNano({
      provider: 'openai',
      model: 'gpt-6.2-sol',
      inputTokens: firstInput,
      maxOutputTokens: 6144,
      concurrency: 1,
      retries: 1,
    }).nano;
    const reserved = committed[0]?.reservationNano ?? 0;
    expect(reserved).toBeGreaterThan(2 * single);
    const settled = committed.at(-1);
    expect(settled?.inputTokens).toBe(2000);
    expect(settled?.outputTokens).toBe(400);
    const report = worker.report().step6[0];
    expect(report?.outcome.kind).toBe('browse');
    expect(await queue.getByTaskId('org_test', 'cr_v2')).toMatchObject({ status: 'finished' });
  });

  it('ignores the v2 payload and keeps the Step 6 reservation while the flag is off', async () => {
    const seen: unknown[] = [];
    const committed: SpendLedgerRow[] = [];
    const { worker, queue } = host(false, seen, committed);
    await queue.enqueue({
      id: 'q-off',
      organizationId: 'org_test',
      taskId: 'cr_off',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [v2Turn(JSON.stringify(payload))],
      nowMs: 0,
    });
    await worker.tick();
    expect(seen).toEqual([null]);
    const legacy = maxReservationNano({
      provider: 'openai',
      model: 'gpt-6.2-sol',
      inputTokens: step6ReservedInputTokens('Owner:\nand for a furnished one?'),
      maxOutputTokens: defaultStep6Spend().maxOutputTokens,
      concurrency: 1,
      retries: 1,
    }).nano;
    expect(committed[0]?.reservationNano).toBe(legacy);
  });

  it('falls back to the Step 6 path when the payload is malformed', async () => {
    const seen: unknown[] = [];
    const { worker, queue } = host(true, seen, []);
    await queue.enqueue({
      id: 'q-bad',
      organizationId: 'org_test',
      taskId: 'cr_bad',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [v2Turn('{"v":2,"message":""}')],
      nowMs: 0,
    });
    await worker.tick();
    expect(seen).toEqual([null]);
  });
});
