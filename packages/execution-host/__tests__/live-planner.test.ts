import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  createLivePlanner,
  plannerEnvironment,
  readLivePlannerConfig,
  STEP6_MESSAGE_OVERHEAD_TOKENS,
  STEP6_REPLY_PRIMING_TOKENS,
  step6ProviderErrorReason,
  step6ReservedInputTokens,
  type StopLatch,
} from '../src/live-planner.js';

const clear: StopLatch = { isSet: async () => false };
const set: StopLatch = { isSet: async () => true };

function modelBody(content: unknown): string {
  return JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] });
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

describe('read-only Step 6 planner', () => {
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
    expect(await planner.answer({ objective: 'weather' })).toEqual({
      kind: 'stopped',
      sent: false,
    });
  });

  it('returns an informational answer from a mocked model response', async () => {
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
        return textResult(200, modelBody({ type: 'answer', text: 'About 176,000.' }));
      },
      pageFetch: async () => {
        throw new Error('page fetch');
      },
    });
    expect(await planner.answer({ objective: 'Coquitlam population' })).toEqual({
      kind: 'answer',
      text: 'About 176,000.',
    });
    expect(seen).toEqual(['http://127.0.0.1:9/chat/completions']);
  });

  it('browses a permitted host through a local fixture and refuses prohibited hosts', async () => {
    await withFixture({ '/statcan': 'fixture population 176000' }, async (port) => {
      const fetched: string[] = [];
      const planner = createLivePlanner({
        apiKey: 'test-key',
        baseUrl: 'http://127.0.0.1',
        model: 'gpt-6.2-sol',
        latch: clear,
        fileLatch: clear,
        locatePage: () => `http://127.0.0.1:${port}/statcan`,
        modelFetch: async (_url, init) => {
          expect(init.redirect).toBe('error');
          return textResult(
            200,
            modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' }),
          );
        },
        pageFetch: async (url, init) => {
          expect(init.redirect).toBe('manual');
          fetched.push(url);
          if (new URL(url).hostname !== '127.0.0.1') throw new Error('external fetch');
          const response = await fetch(url, { redirect: 'manual', signal: init.signal });
          return { status: response.status, headers: response.headers, body: response.body };
        },
      });
      const outcome = await planner.answer({ objective: 'population' });
      expect(outcome).toMatchObject({
        kind: 'browse',
        host: 'www.statcan.gc.ca',
        excerpt: 'fixture population 176000',
      });
      expect(fetched).toEqual([`http://127.0.0.1:${port}/statcan`]);
    });

    const blocked = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'browse', url: 'https://www.realtor.ca/map' })),
      pageFetch: async () => {
        throw new Error('prohibited host was fetched');
      },
    });
    expect(await blocked.answer({ objective: 'listings' })).toEqual({
      kind: 'refused',
      reason: 'prohibited',
    });
  });

  it('uses the weather fallback only when the primary host cannot be reached', async () => {
    await withFixture({ '/ec': 'fixture rain' }, async (port) => {
      const seen: string[] = [];
      const planner = createLivePlanner({
        apiKey: 'test-key',
        baseUrl: 'http://127.0.0.1',
        model: 'gpt-6.2-sol',
        latch: clear,
        fileLatch: clear,
        locatePage: (permitted) => {
          seen.push(permitted);
          return permitted.includes('weather.gc.ca')
            ? `http://127.0.0.1:${port}/ec`
            : 'http://127.0.0.1:9/down';
        },
        modelFetch: async () =>
          textResult(
            200,
            modelBody({
              type: 'browse',
              url: 'https://www.theweathernetwork.com/ca/weather/british-columbia/coquitlam',
            }),
          ),
        pageFetch: async (url, init) => {
          expect(init.redirect).toBe('manual');
          if (new URL(url).hostname !== '127.0.0.1') throw new Error('external fetch');
          if (url.endsWith('/down')) throw new Error('unreachable');
          const response = await fetch(url, { redirect: 'manual', signal: init.signal });
          return { status: response.status, headers: response.headers, body: response.body };
        },
      });
      expect(await planner.answer({ objective: 'weather' })).toMatchObject({
        kind: 'browse',
        host: 'weather.gc.ca',
        excerpt: 'fixture rain',
      });
      expect(seen[1]).toBe('https://weather.gc.ca/ca/weather/british-columbia/coquitlam');
    });
  });

  it('does not execute a consequential model reply', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'consequential', summary: 'send the email' })),
      pageFetch: async () => {
        throw new Error('consequential reply was fetched');
      },
    });
    expect(await planner.answer({ objective: 'email the client' })).toEqual({
      kind: 'needs_gate',
      summary: 'send the email',
    });
  });

  it('refuses a redirect from a permitted host to a prohibited host', async () => {
    const fetched: string[] = [];
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' })),
      pageFetch: async (url, init) => {
        expect(init.redirect).toBe('manual');
        fetched.push(url);
        return textResult(302, '', { location: 'https://www.realtor.ca/map' });
      },
    });
    expect(await planner.answer({ objective: 'population' })).toEqual({
      kind: 'refused',
      reason: 'prohibited',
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
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' })),
      pageFetch: async (url) => {
        fetched.push(url);
        return textResult(302, '', { location: 'http://127.0.0.1/secret' });
      },
    });
    expect(await planner.answer({ objective: 'population' })).toEqual({
      kind: 'refused',
      reason: 'private-destination',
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
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' })),
      pageFetch: async () => textResult(404, 'secret excerpt'),
    });
    expect(await planner.answer({ objective: 'population' })).toEqual({
      kind: 'refused',
      reason: 'http-status',
    });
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
    const pending = planner.answer({ objective: 'population' });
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
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' })),
      pageFetch: async (_url, init) => {
        start();
        await new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
        return textResult(200, 'late');
      },
    });
    const pending = planner.answer({ objective: 'population' });
    await started;
    const began = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 200));
    stopped = true;
    await expect(pending).resolves.toEqual({ kind: 'stopped' });
    expect(Date.now() - began).toBeLessThan(1_000);
  });

  it('maps a page-body read failure to a refusal instead of rejecting', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://example.test',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async () =>
        textResult(200, modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' })),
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
    await expect(planner.answer({ objective: 'population' })).resolves.toEqual({
      kind: 'refused',
      reason: 'read-failed',
    });
  });

  it('sends the output cap and keeps provider usage on the answer', async () => {
    let body = '';
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6.2-sol',
      maxOutputTokens: 128,
      latch: clear,
      fileLatch: clear,
      pageFetch: async () => {
        throw new Error('no page');
      },
      modelFetch: async (_url, init) => {
        body = init.body ?? '';
        return textResult(
          200,
          JSON.stringify({
            usage: {
              prompt_tokens: 11,
              completion_tokens: 3,
              prompt_tokens_details: { cached_tokens: 2 },
            },
            choices: [
              { message: { content: JSON.stringify({ type: 'answer', text: 'Coquitlam.' }) } },
            ],
          }),
        );
      },
    });
    await expect(planner.answer({ objective: 'population' })).resolves.toEqual({
      kind: 'answer',
      text: 'Coquitlam.',
      usage: { inputTokens: 11, cachedInputTokens: 2, outputTokens: 3, source: 'provider' },
    });
    const sent = JSON.parse(body) as Record<string, unknown>;
    expect(sent.max_completion_tokens).toBe(128);
    expect(sent).not.toHaveProperty('max_tokens');
    expect(sent.reasoning_effort).toBe('low');
    // Only parameters GPT-6.2 Sol accepts on Chat Completions are sent.
    expect(Object.keys(sent).sort()).toEqual(
      ['max_completion_tokens', 'messages', 'model', 'reasoning_effort'].sort(),
    );
  });

  it('defaults the output cap to 4096 tokens', async () => {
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
        return textResult(200, modelBody({ type: 'answer', text: 'ok' }));
      },
    });
    await planner.answer({ objective: 'population' });
    expect(JSON.parse(body).max_completion_tokens).toBe(4096);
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
    const outcome = await planner.answer({ objective: 'secret plan' });
    expect(outcome).toEqual({
      kind: 'refused',
      reason: 'model-error:400:unsupported_parameter:max_tokens',
    });
    expect(JSON.stringify(outcome)).not.toContain('secret');
    expect(JSON.stringify(outcome)).not.toContain('sk-');
    expect(outcome).not.toHaveProperty('usage');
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

  it('reports an empty reply cut off by the output cap with its usage', async () => {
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
          200,
          JSON.stringify({
            usage: { prompt_tokens: 800, completion_tokens: 4096 },
            choices: [{ message: { content: '' }, finish_reason: 'length' }],
          }),
        ),
    });
    await expect(planner.answer({ objective: 'population' })).resolves.toEqual({
      kind: 'refused',
      reason: 'model-incomplete:length',
      usage: { inputTokens: 800, cachedInputTokens: null, outputTokens: 4096, source: 'provider' },
    });
  });

  it('reserves at least one token per UTF-8 byte plus message overhead', () => {
    const cafe = step6ReservedInputTokens('café');
    const ascii = step6ReservedInputTokens('cafe');
    expect(Buffer.byteLength('café', 'utf8')).toBe(5);
    expect(cafe - ascii).toBe(1);
    expect(cafe).toBeGreaterThanOrEqual(
      5 + 2 * STEP6_MESSAGE_OVERHEAD_TOKENS + STEP6_REPLY_PRIMING_TOKENS,
    );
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
