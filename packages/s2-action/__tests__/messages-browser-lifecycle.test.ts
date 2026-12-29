import { createRequire } from 'node:module';
import type { BrowserContext, Route } from 'playwright-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { messagesNetworkHosts, startMessagesProxy } from '../src/conversation-egress.js';
import { openMessagesBrowser } from '../src/messages-browser.js';

vi.mock('../src/conversation-egress.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/conversation-egress.js')>()),
  startMessagesProxy: vi.fn(),
  messagesBlockedHostLogger: () => () => undefined,
}));

// Use the same CommonJS module instance as openMessagesBrowser's dynamic loader.
const { chromium } = createRequire(import.meta.url)(
  'playwright-core',
) as typeof import('playwright-core');
const ROOT = 'https://messages.google.com';
const INBOX = ROOT + '/web/u/1/conversations';
const config = {
  executablePath: process.execPath,
  userDataDir: 'brave-profile-mi003',
  headless: true,
  hosts: messagesNetworkHosts(undefined)!,
};

type Scenario = 'ready' | 'timeout' | 'iframe-timeout' | 'sign-in' | 'dialog' | 'blank-failure';

function fixture(scenario: Scenario) {
  const events: string[] = [];
  let url = 'about:blank';
  let handler: ((route: Route) => Promise<void>) | undefined;
  const mainFrame = {};
  const restored = {
    url: () => INBOX,
    close: vi.fn(async () => {
      events.push('restored:close');
    }),
  };
  const fresh = {
    isClosed: () => false,
    mainFrame: () => mainFrame,
    url: () => url,
    goto: vi.fn(async (destination: string) => {
      if (destination === 'about:blank') {
        events.push('fresh:blank');
        if (scenario === 'blank-failure') throw new Error('blank failed');
        url = destination;
        return;
      }
      expect(destination).toBe(ROOT + '/web');
      expect(restored.close).toHaveBeenCalledOnce();
      expect(events.slice(0, 4)).toEqual(['route', 'websocket', 'new-page', 'restored:close']);
      events.push('fresh:goto');
      // Each successful load also issues a blocked Google account background request.
      const navigation =
        scenario === 'sign-in' || scenario === 'dialog' || scenario === 'iframe-timeout';
      const blocked = {
        request: () => ({
          url: () => 'https://accounts.google.com/fixture',
          isNavigationRequest: () => navigation,
          resourceType: () => (navigation ? 'document' : 'fetch'),
          frame: () => (scenario === 'iframe-timeout' ? {} : mainFrame),
        }),
        abort: vi.fn(async () => undefined),
        continue: vi.fn(async () => undefined),
      };
      await handler!(blocked as unknown as Route);
      expect(blocked.abort).toHaveBeenCalledOnce();
      expect(blocked.continue).not.toHaveBeenCalled();
      if (scenario === 'sign-in') throw new Error('navigation aborted');
      if (scenario === 'timeout' || scenario === 'iframe-timeout')
        throw new Error('fixture timeout');
      url = INBOX;
    }),
    getByRole: (role: string) => ({
      count: async () => (role === 'dialog' && scenario === 'dialog' ? 1 : 0),
    }),
    locator: () => ({
      first: () => ({ waitFor: async () => undefined }),
    }),
  };
  const context = {
    route: vi.fn(async (_pattern: string, fn: (route: Route) => Promise<void>) => {
      handler = fn;
      events.push('route');
    }),
    routeWebSocket: vi.fn(async () => {
      events.push('websocket');
    }),
    newPage: vi.fn(async () => {
      events.push('new-page');
      return fresh;
    }),
    pages: () => [restored, fresh],
    on: vi.fn(),
    close: vi.fn(async () => {
      events.push('context:close');
    }),
  };
  vi.mocked(startMessagesProxy).mockResolvedValueOnce({
    server: 'http://127.0.0.1:12345',
    username: 'fixture',
    password: 'fixture',
    close: vi.fn(async () => {
      events.push('proxy:close');
    }),
  });
  return { context: context as unknown as BrowserContext, events };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(startMessagesProxy).mockReset();
});

describe('MI-003 browser lifecycle', () => {
  it('uses a fresh routed tab on every reopen and closes Chromium before the proxy', async () => {
    const launch = vi.spyOn(chromium, 'launchPersistentContext');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { context, events } = fixture('ready');
      launch.mockResolvedValueOnce(context);
      const browser = await openMessagesBrowser(config);
      await browser.close();
      expect(events).toEqual([
        'route',
        'websocket',
        'new-page',
        'restored:close',
        'fresh:goto',
        'fresh:blank',
        'context:close',
        'proxy:close',
      ]);
    }
    expect(launch).toHaveBeenCalledTimes(5);
  });

  it.each([
    ['timeout', 'fixture timeout'],
    ['iframe-timeout', 'fixture timeout'],
    ['sign-in', 'messages-authentication-required'],
    ['dialog', 'messages-owner-intervention-required'],
  ] as const)('preserves the correct startup diagnosis for %s', async (scenario, expected) => {
    const { context, events } = fixture(scenario);
    vi.spyOn(chromium, 'launchPersistentContext').mockResolvedValueOnce(context);
    await expect(openMessagesBrowser(config)).rejects.toThrow(expected);
    expect(events.slice(-3)).toEqual(['fresh:blank', 'context:close', 'proxy:close']);
  });

  it('closes Chromium and then the proxy even if blank-page cleanup fails', async () => {
    const { context, events } = fixture('blank-failure');
    vi.spyOn(chromium, 'launchPersistentContext').mockResolvedValueOnce(context);
    const browser = await openMessagesBrowser(config);
    await browser.close();
    expect(events.slice(-3)).toEqual(['fresh:blank', 'context:close', 'proxy:close']);
  });
});
