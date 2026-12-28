import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CONVERSATION_ACTION_UNAVAILABLE,
  CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS,
} from '../src/conversation.js';
import {
  createLivePlanner,
  plannerEnvironment,
  readLivePlannerConfig,
  step6ProviderErrorReason,
  type StopLatch,
  type ConversationRequest,
} from '../src/live-planner.js';

const clear: StopLatch = { isSet: async () => false };
const set: StopLatch = { isSet: async () => true };

function request(
  message: string,
  maxOutputTokens = CONVERSATION_DEFAULT_MAX_OUTPUT_TOKENS,
): ConversationRequest {
  return {
    payload: { v: 2, message, history: [], instructions: [] },
    reasoning: 'medium',
    maxOutputTokens,
    nowMs: Date.now(),
  };
}

function textResult(status: number, text: string, headers: Record<string, string> = {}) {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    headers: { get: (name: string) => lower.get(name.toLowerCase()) ?? null },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
  };
}

function reply(
  message: { content?: string | null; tool?: { name: string; args: Record<string, unknown> } },
  usage: { input_tokens: number; output_tokens: number } = { input_tokens: 11, output_tokens: 3 },
): string {
  const output: unknown[] = [];
  if (message.tool) {
    output.push({
      id: 'fc_1',
      type: 'function_call',
      call_id: 'call_1',
      name: message.tool.name,
      arguments: JSON.stringify(message.tool.args),
      status: 'completed',
    });
  }
  if (typeof message.content === 'string' && message.content.length > 0) {
    output.push({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: message.content, annotations: [] }],
    });
  }
  return JSON.stringify({
    id: 'resp_1',
    object: 'response',
    status: 'completed',
    output,
    usage: {
      input_tokens: usage.input_tokens,
      input_tokens_details: { cached_tokens: 2 },
      output_tokens: usage.output_tokens,
    },
  });
}

async function withFixture(
  pages: Record<string, string>,
  run: (port: number) => Promise<void>,
): Promise<void> {
  const server = createServer((request, response) => {
    const body = pages[request.url ?? ''] ?? '';
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const address = server.address() as AddressInfo;
    await run(address.port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function browseThenAnswer(url: string, answer: string) {
  const replies = [
    reply({ tool: { name: 'read_page', args: { url } } }),
    reply({ content: answer }),
  ];
  return async () => textResult(200, replies.shift() ?? reply({ content: 'extra' }));
}

describe('read-only conversation planner', () => {
  it('stays off unless the flag is exactly true and a key is present', () => {
    expect(readLivePlannerConfig({}).enabled).toBe(false);
    expect(readLivePlannerConfig({ ROCKET_STEP6_LIVE_PLANNER: 'true' }).enabled).toBe(false);
    expect(
      readLivePlannerConfig({ OPENAI_API_KEY: 'test-key', ROCKET_STEP6_LIVE_PLANNER: 'TRUE' })
        .enabled,
    ).toBe(false);
    expect(
      readLivePlannerConfig({
        ROCKET_STEP6_LIVE_PLANNER: 'true',
        OPENAI_API_KEY: 'test-key',
        OPENAI_BASE_URL: 'http://127.0.0.1/v1',
      }).enabled,
    ).toBe(false);
    const on = readLivePlannerConfig({
      ROCKET_STEP6_LIVE_PLANNER: 'true',
      OPENAI_API_KEY: 'test-key',
    });
    expect(on.enabled).toBe(true);
    expect(on.apiKey).toBe('test-key');
  });

  it('does not call the model when the org-stop latch is set', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: set,
      modelFetch: async () => {
        throw new Error('model called during stop');
      },
      pageFetch: async () => {
        throw new Error('page called during stop');
      },
    });
    expect(await planner.answer({ conversation: request('weather') })).toEqual({
      kind: 'stopped',
      sent: false,
    });
  });

  it('returns an informational answer from a mocked Responses call', async () => {
    const seen: string[] = [];
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1:9',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async (url, init) => {
        seen.push(url);
        expect(init.headers.authorization).toBe('Bearer test-key');
        expect(init.redirect).toBe('error');
        expect(url.startsWith('https://')).toBe(false);
        return textResult(200, reply({ content: 'About 176,000.' }));
      },
      pageFetch: async () => {
        throw new Error('page fetch');
      },
    });
    expect(await planner.answer({ conversation: request('Coquitlam population') })).toMatchObject({
      kind: 'answer',
      text: 'About 176,000.',
    });
    expect(seen).toEqual(['http://127.0.0.1:9/responses']);
  });

  it('reads a public host through a local fixture and does not fetch a private address', async () => {
    await withFixture(
      { '/statcan': 'Fixture page: the population of Coquitlam is about 176,000 people.' },
      async (port) => {
        const fetched: string[] = [];
        const planner = createLivePlanner({
          apiKey: 'test-key',
          baseUrl: 'http://127.0.0.1',
          model: 'gpt-6.2-sol',
          latch: clear,
          fileLatch: clear,
          locatePage: () => `http://127.0.0.1:${port}/statcan`,
          modelFetch: browseThenAnswer(
            'https://www.statcan.gc.ca/en/fixture',
            'About 176,000 according to the page.',
          ),
          pageFetch: async (url, init) => {
            expect(init.redirect).toBe('manual');
            fetched.push(url);
            if (new URL(url).hostname !== '127.0.0.1') throw new Error('external fetch');
            const response = await fetch(url, { redirect: 'manual', signal: init.signal });
            return { status: response.status, headers: response.headers, body: response.body };
          },
        });
        const outcome = await planner.answer({ conversation: request('population') });
        expect(outcome).toMatchObject({ kind: 'browse', host: 'www.statcan.gc.ca' });
        expect(fetched).toEqual([`http://127.0.0.1:${port}/statcan`]);
      },
    );

    const blocked = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: browseThenAnswer('https://127.0.0.1/secret', 'That source is unavailable.'),
      pageFetch: async () => {
        throw new Error('private host was fetched');
      },
    });
    expect(await blocked.answer({ conversation: request('listings') })).toMatchObject({
      kind: 'answer',
      text: 'That source is unavailable.',
    });
  });

  it('lets the model choose a new permitted source after a failed page read', async () => {
    const primary = 'https://www.theweathernetwork.com/ca/weather/british-columbia/coquitlam';
    const alternate = 'https://weather.gc.ca/city/pages/bc-18_metric_e.html';
    const seen: string[] = [];
    const replies = [
      reply({ tool: { name: 'read_page', args: { url: primary } } }),
      reply({ tool: { name: 'read_page', args: { url: alternate } } }),
      reply({ content: 'Rain is in the forecast.' }),
    ];
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async (_url, init) => {
        if (replies.length === 2) {
          expect(init.body).toContain('The page could not be read (unreachable)');
          expect(init.body).toContain('Try another reliable permitted source');
          expect(seen).toEqual([primary]);
        }
        return textResult(200, replies.shift()!);
      },
      pageFetch: async (url, init) => {
        expect(init.redirect).toBe('manual');
        seen.push(url);
        if (url === primary) throw new Error('unreachable');
        expect(url).toBe(alternate);
        return textResult(
          200,
          'Fixture forecast: rain is expected in Coquitlam through the afternoon.',
        );
      },
    });
    expect(await planner.answer({ conversation: request('weather') })).toMatchObject({
      kind: 'browse',
      url: alternate,
      host: 'weather.gc.ca',
    });
    expect(seen).toEqual([primary, alternate]);
  });

  it('attributes a permitted redirect to the final source', async () => {
    const start = 'https://example.com/start';
    const final = 'https://example.org/report';
    const seen: string[] = [];
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: browseThenAnswer(start, 'About 176,000 from the report.'),
      pageFetch: async (url) => {
        seen.push(url);
        return url === start
          ? textResult(302, '', { location: final })
          : textResult(200, 'Fixture report: the population of Coquitlam is about 176,000 people.');
      },
    });
    expect(await planner.answer({ conversation: request('population') })).toMatchObject({
      kind: 'browse',
      url: final,
      host: 'example.org',
    });
    expect(seen).toEqual([start, final]);
  });

  it('does not execute a consequential model reply', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async () =>
        textResult(
          200,
          reply({ tool: { name: 'request_owner_approval', args: { summary: 'send the email' } } }),
        ),
      pageFetch: async () => {
        throw new Error('consequential reply was fetched');
      },
    });
    expect(await planner.answer({ conversation: request('email the client') })).toMatchObject({
      kind: 'answer',
      text: CONVERSATION_ACTION_UNAVAILABLE,
    });
  });

  it.each([
    'https://127.0.0.1/secret',
    'https://vancouver.craigslist.org/',
    'https://bcres.paragonrels.com/',
  ])('refuses a redirect from a public host to %s', async (location) => {
    const fetched: string[] = [];
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: browseThenAnswer(
        'https://www.statcan.gc.ca/en/fixture',
        'That source is unavailable.',
      ),
      pageFetch: async (url, init) => {
        expect(init.redirect).toBe('manual');
        fetched.push(url);
        return textResult(302, '', { location });
      },
    });
    expect(await planner.answer({ conversation: request('population') })).toMatchObject({
      kind: 'answer',
      text: 'That source is unavailable.',
    });
    expect(fetched).toEqual(['https://www.statcan.gc.ca/en/fixture']);
  });

  it('refuses a redirect to a loopback address', async () => {
    const fetched: string[] = [];
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: browseThenAnswer(
        'https://www.statcan.gc.ca/en/fixture',
        'That source is unavailable.',
      ),
      pageFetch: async (url) => {
        fetched.push(url);
        return textResult(302, '', { location: 'http://127.0.0.1/secret' });
      },
    });
    expect(await planner.answer({ conversation: request('population') })).toMatchObject({
      kind: 'answer',
      text: 'That source is unavailable.',
    });
    expect(fetched).toEqual(['https://www.statcan.gc.ca/en/fixture']);
  });

  it('does not treat an HTTP error as a page excerpt', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: browseThenAnswer(
        'https://www.statcan.gc.ca/en/fixture',
        'The source was unavailable.',
      ),
      pageFetch: async () => textResult(404, 'secret excerpt'),
    });
    const outcome = await planner.answer({ conversation: request('population') });
    expect(outcome).toMatchObject({ kind: 'answer', text: 'The source was unavailable.' });
    expect(JSON.stringify(outcome)).not.toContain('secret excerpt');
  });

  it('aborts an in-flight model fetch when the stop latch is set', async () => {
    let stopped = false;
    let start: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: { isSet: async () => stopped },
      fileLatch: clear,
      modelFetch: async (_url, init) => {
        start();
        await new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
        return textResult(200, '{}');
      },
      pageFetch: async () => {
        throw new Error('page fetch');
      },
    });
    const pending = planner.answer({ conversation: request('population') });
    await started;
    const began = Date.now();
    stopped = true;
    expect(await pending).toEqual({ kind: 'stopped' });
    expect(Date.now() - began).toBeLessThan(1_000);
  });

  it('stops a hanging page fetch when the latch flips after about 200 ms', async () => {
    let stopped = false;
    let start: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: { isSet: async () => stopped },
      fileLatch: clear,
      modelFetch: browseThenAnswer(
        'https://www.statcan.gc.ca/en/fixture',
        'The source was unavailable.',
      ),
      pageFetch: async (_url, init) => {
        start();
        await new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
        return textResult(200, 'late');
      },
    });
    const pending = planner.answer({ conversation: request('population') });
    await started;
    const began = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 200));
    stopped = true;
    await expect(pending).resolves.toMatchObject({ kind: 'stopped' });
    expect(Date.now() - began).toBeLessThan(1_000);
  });

  it('maps a page-body read failure to an unavailable-source answer', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: browseThenAnswer(
        'https://www.statcan.gc.ca/en/fixture',
        'The source was unavailable.',
      ),
      pageFetch: async () => ({
        status: 200,
        headers: { get: () => null },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error('broken stream'));
          },
        }),
      }),
    });
    await expect(planner.answer({ conversation: request('population') })).resolves.toMatchObject({
      kind: 'answer',
      text: 'The source was unavailable.',
    });
  });

  it('sends the Responses output cap and keeps provider usage on the answer', async () => {
    let body = '';
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      pageFetch: async () => {
        throw new Error('no page');
      },
      modelFetch: async (_url, init) => {
        body = init.body ?? '';
        return textResult(200, reply({ content: 'Coquitlam.' }));
      },
    });
    await expect(
      planner.answer({ conversation: request('population', 128) }),
    ).resolves.toMatchObject({
      kind: 'answer',
      text: 'Coquitlam.',
      usage: { inputTokens: 11, cachedInputTokens: 2, outputTokens: 3, source: 'provider' },
    });
    const sent = JSON.parse(body) as Record<string, unknown>;
    expect(sent.max_output_tokens).toBe(128);
    expect(sent.store).toBe(false);
    expect(sent.reasoning).toEqual({ effort: 'medium' });
  });

  it('classifies a provider error by status and code without the message', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      pageFetch: async () => {
        throw new Error('no page');
      },
      modelFetch: async () =>
        textResult(
          400,
          JSON.stringify({
            error: {
              message: "Unsupported parameter: 'max_tokens'. Objective: secret plan sk-test-123",
              type: 'invalid_request_error',
              param: 'max_tokens',
              code: 'unsupported_parameter',
            },
          }),
        ),
    });
    const outcome = await planner.answer({ conversation: request('secret plan') });
    expect(outcome).toMatchObject({
      kind: 'refused',
      reason: 'model-error:400:unsupported_parameter:max_tokens',
    });
    expect(JSON.stringify(outcome)).not.toContain('secret');
    expect(JSON.stringify(outcome)).not.toContain('sk-');
  });

  it('keeps only identifier-shaped provider fields and caps the reason at 64 characters', () => {
    expect(step6ProviderErrorReason(502, '<html>Bad gateway</html>')).toBe(
      'model-error:502:unknown',
    );
    expect(
      step6ProviderErrorReason(
        429,
        JSON.stringify({ error: { type: 'tokens', code: 'rate_limit_exceeded', message: 'x' } }),
      ),
    ).toBe('model-error:429:rate_limit_exceeded');
    expect(
      step6ProviderErrorReason(
        401,
        JSON.stringify({ error: { type: 'invalid_request_error', code: 'Bad key sk-abc def' } }),
      ),
    ).toBe('model-error:401:invalid_request_error');
    expect(step6ProviderErrorReason(999, '{}')).toBe('model-error:0:unknown');
    const long = step6ProviderErrorReason(
      400,
      JSON.stringify({ error: { code: 'a'.repeat(48), param: 'b'.repeat(48) } }),
    );
    expect(long.length).toBeLessThanOrEqual(64);
  });

  it('reads the planner key from the worker env file and ignores Vercel', () => {
    expect(
      plannerEnvironment(
        { VERCEL: '1', OPENAI_API_KEY: 'secret', ROCKET_STEP6_LIVE_PLANNER: 'true' },
        () => 'OPENAI_API_KEY=secret\nROCKET_STEP6_LIVE_PLANNER=true\n',
      ),
    ).toEqual({});
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'rocket-env-')), 'worker.env');
    writeFileSync(file, 'ROCKET_STEP6_LIVE_PLANNER=true\nOPENAI_API_KEY=from-file\n');
    const read = plannerEnvironment(
      {
        ROCKET_WORKER_ENV_FILE: file,
        OPENAI_API_KEY: 'from-process',
        ROCKET_STEP6_LIVE_PLANNER: 'true',
      },
      (target) => readFileSync(target, 'utf8'),
    );
    expect(read.OPENAI_API_KEY).toBe('from-file');
    expect(
      readLivePlannerConfig(
        plannerEnvironment(
          {
            ROCKET_WORKER_ENV_FILE: `${file}-missing`,
            OPENAI_API_KEY: 'from-process',
            ROCKET_STEP6_LIVE_PLANNER: 'true',
          },
          () => null,
        ),
      ).enabled,
    ).toBe(false);
  });
});
