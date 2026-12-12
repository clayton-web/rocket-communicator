import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { createLivePlanner, readLivePlannerConfig, type StopLatch } from '../src/live-planner.js';

const clear: StopLatch = { isSet: async () => false };
const set: StopLatch = { isSet: async () => true };

function modelBody(content: unknown): string {
  return JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] });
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
    expect(await planner.answer({ objective: 'weather' })).toEqual({ kind: 'stopped' });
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
        expect(url.startsWith('https://')).toBe(false);
        return {
          status: 200,
          text: async () => modelBody({ type: 'answer', text: 'About 176,000.' }),
        };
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
        modelFetch: async () => ({
          status: 200,
          text: async () =>
            modelBody({ type: 'browse', url: 'https://www.statcan.gc.ca/en/fixture' }),
        }),
        pageFetch: async (url) => {
          fetched.push(url);
          if (new URL(url).hostname !== '127.0.0.1') throw new Error('external fetch');
          const response = await fetch(url);
          return { status: response.status, text: () => response.text() };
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
      modelFetch: async () => ({
        status: 200,
        text: async () => modelBody({ type: 'browse', url: 'https://www.realtor.ca/map' }),
      }),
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
      const planner = createLivePlanner({
        apiKey: 'test-key',
        baseUrl: 'http://127.0.0.1',
        model: 'gpt-6.2-sol',
        latch: clear,
        fileLatch: clear,
        locatePage: (permitted) =>
          permitted.includes('weather.gc.ca')
            ? `http://127.0.0.1:${port}/ec`
            : 'http://127.0.0.1:9/down',
        modelFetch: async () => ({
          status: 200,
          text: async () =>
            modelBody({
              type: 'browse',
              url: 'https://www.theweathernetwork.com/ca/weather/british-columbia/coquitlam',
            }),
        }),
        pageFetch: async (url) => {
          if (new URL(url).hostname !== '127.0.0.1') throw new Error('external fetch');
          if (url.endsWith('/down')) throw new Error('unreachable');
          const response = await fetch(url);
          return { status: response.status, text: () => response.text() };
        },
      });
      expect(await planner.answer({ objective: 'weather' })).toMatchObject({
        kind: 'browse',
        host: 'weather.gc.ca',
        excerpt: 'fixture rain',
      });
    });
  });

  it('does not execute a consequential model reply', async () => {
    const planner = createLivePlanner({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1',
      model: 'gpt-6.2-sol',
      latch: clear,
      fileLatch: clear,
      modelFetch: async () => ({
        status: 200,
        text: async () => modelBody({ type: 'consequential', summary: 'send the email' }),
      }),
      pageFetch: async () => {
        throw new Error('consequential reply was fetched');
      },
    });
    expect(await planner.answer({ objective: 'email the client' })).toEqual({
      kind: 'needs_gate',
      summary: 'send the email',
    });
  });
});
