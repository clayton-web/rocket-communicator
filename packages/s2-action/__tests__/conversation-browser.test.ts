import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  attachConversationBrowser,
  conversationRequestMode,
  readConversationReadRpcUrls,
  routeConversationRequest,
  readConversationBrowserConfig,
  type ConversationPage,
} from '../src/conversation-browser.js';

const nodeRequire = createRequire(import.meta.url);

function throwingPage(): ConversationPage {
  const fail = async () => {
    throw new Error('selector detached');
  };
  const locator = {
    click: fail,
    press: fail,
    fill: fail,
    waitFor: fail,
    first() {
      return locator;
    },
    evaluate: fail,
  };
  return {
    url: () => 'https://example.com/app',
    title: async () => 'Example',
    evaluate: fail,
    locator: () => locator,
    getByText: () => locator,
    goto: fail,
    frames: () => [],
    mainFrame() {
      return this;
    },
    waitForTimeout: fail,
    mouse: { wheel: fail },
    screenshot: fail,
  };
}

describe('operator-reviewed browser read RPCs', () => {
  const endpoint = 'https://api.example.com/v1/items:get';
  const urls = readConversationReadRpcUrls(endpoint);
  const key = 'example-public-key-not-a-secret';
  const request = (method: string, url: string, type = 'xhr', navigation = false) => ({
    method: () => method,
    url: () => url,
    resourceType: () => type,
    isNavigationRequest: () => navigation,
  });

  it('is off by default and fails closed on bad settings', () => {
    expect(readConversationReadRpcUrls(undefined)).toEqual([]);
    expect(urls).toEqual([endpoint]);
    for (const invalid of [
      'https://api.example.com/*',
      'https://api.example.com/v1/items:get?key=x',
      'https://127.0.0.1/items:get',
      'https://api.example.com/logout',
      'https://messages.google.com/v1/items:get',
      'https://bcres.paragonrels.com/v1/items:get',
    ]) {
      expect(readConversationReadRpcUrls(endpoint + ',' + invalid)).toEqual([]);
    }
    expect(conversationRequestMode(request('POST', endpoint), [], [])).toBe('abort');
  });

  it('allows only the reviewed background operation and its preflight', () => {
    expect(conversationRequestMode(request('GET', 'https://example.com/'), [], [])).toBe(
      'continue',
    );
    for (const method of ['POST', 'OPTIONS']) {
      expect(conversationRequestMode(request(method, endpoint + '?key=' + key), [], urls)).toBe(
        'read-rpc',
      );
    }
    for (const denied of [
      request('POST', endpoint, 'document', true),
      request('POST', endpoint, 'ping'),
      request('POST', endpoint + '/extra'),
      request('POST', endpoint + '?token=secret'),
      request('POST', endpoint + '?key=' + key + ';token=secret'),
      request('POST', endpoint + '?key=' + key + '&action=delete'),
      request('POST', 'https://api.example.com/batch'),
      request('PUT', endpoint),
      request('PATCH', endpoint),
      request('DELETE', endpoint),
      request('GET', endpoint + '?key=' + key),
    ])
      expect(conversationRequestMode(denied, [], urls)).toBe('abort');
  });

  it('does not follow RPC redirects, retry or fall back to unrestricted continuation', async () => {
    const events: string[] = [];
    const route = (status: number) => ({
      request: () => request('POST', endpoint),
      fetch: async (options: unknown) => {
        expect(options).toEqual({ maxRedirects: 0, maxRetries: 0, timeout: 15_000 });
        events.push('fetch');
        return {
          status: () => status,
          dispose: async () => {
            events.push('dispose');
          },
        };
      },
      fulfill: async () => {
        events.push('fulfill');
      },
      abort: async () => {
        events.push('abort');
      },
      continue: async () => {
        events.push('continue');
      },
    });
    await routeConversationRequest(route(307), [], urls);
    expect(events.splice(0)).toEqual(['fetch', 'abort', 'dispose']);
    await routeConversationRequest(route(200), [], urls);
    expect(events.splice(0)).toEqual(['fetch', 'fulfill', 'dispose']);
    await routeConversationRequest(route(200), [], []);
    expect(events).toEqual(['abort']);
  });
});

describe('conversation browser tool errors', () => {
  it('returns plain-text errors instead of throwing', async () => {
    const browser = attachConversationBrowser(throwingPage(), { allowPrivate: true });
    await expect(browser.open('https://example.com/app')).resolves.toMatch(/^Browser open failed:/);
    const brokenRead = attachConversationBrowser(
      {
        ...throwingPage(),
        url: () => {
          throw new Error('page closed');
        },
      },
      { allowPrivate: true },
    );
    await expect(brokenRead.read()).resolves.toMatch(/^Browser read failed:/);
    await expect(browser.click({ selector: '#missing' })).resolves.toBe(
      'Browser click failed: no matching control.',
    );
    await expect(browser.fill('#missing', 'x')).resolves.toBe(
      'Browser fill failed: no matching field.',
    );
    await expect(browser.wait(10)).resolves.toMatch(/^Browser wait failed:/);
    await expect(browser.scroll('down')).resolves.toMatch(/^Browser scroll failed:/);
    await expect(browser.screenshot()).resolves.toEqual({
      ok: false,
      error: expect.stringMatching(/^Browser screenshot failed:/),
    });
  });
});

describe('conversation browser refused addresses', () => {
  it('passes only operator-configured exact hosts to browser entry and landed-page checks', async () => {
    const config = readConversationBrowserConfig({
      CORE_BROWSER_EXECUTABLE: 'test',
      CORE_BROWSER_USER_DATA_DIR: 'test',
      CORE_CONVERSATION_AUTHORIZED_SOURCE_HOSTS: 'bcres.paragonrels.com',
    });
    expect(config?.authorizedSourceHosts).toEqual(['bcres.paragonrels.com']);
    let url = 'about:blank';
    const visited: string[] = [];
    const browser = attachConversationBrowser(
      {
        ...throwingPage(),
        url: () => url,
        goto: async (target) => {
          visited.push(target);
          url = target;
        },
      },
      { authorizedSourceHosts: config?.authorizedSourceHosts },
    );
    expect(await browser.open('https://other.paragonrels.com/')).toBe('That URL is refused.');
    expect(await browser.open('https://bcres.paragonrels.com/')).not.toContain('refused');
    expect(visited).toEqual(['https://bcres.paragonrels.com/']);
    url = 'https://other.paragonrels.com/';
    expect(await browser.read()).toBe('The browser landed on a refused address.');
    expect(await browser.click({ selector: 'button' })).toBe(
      'The browser landed on a refused address.',
    );
  });

  it('does not act on or expose a denied page', async () => {
    const browser = attachConversationBrowser({
      ...throwingPage(),
      url: () => 'https://bcres.paragonrels.com/',
    });
    await expect(browser.open('https://realtor.ca/')).resolves.toBe('That URL is refused.');
    for (const output of [
      await browser.read(),
      await browser.read({ offset: 0 }),
      await browser.click({ selector: '#button' }),
      await browser.fill('#field', 'value'),
      await browser.wait(1),
      await browser.scroll('down'),
    ]) {
      expect(output).toBe('The browser landed on a refused address.');
    }
    await expect(browser.screenshot()).resolves.toEqual({
      ok: false,
      error: 'The browser landed on a refused address.',
    });
  });
});

describe('conversation browser frames and controls', () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
    roots.length = 0;
  });

  it('lists controls, reads same-origin frames, and refuses password fields', async () => {
    const pages: Record<string, string> = {
      '/': `<!doctype html><html><body>
        <h1>Workspace</h1>
        <button id="outer">Outer</button>
        <iframe src="/app"></iframe>
      </body></html>`,
      '/app': `<!doctype html><html><body>
        <p>Inner listing board</p>
        <button id="inner-go">Search listings</button>
        <input id="city" name="city" placeholder="City" />
        <input id="search" type="search" aria-label="Search files" onkeydown="if(event.key==='Enter') document.getElementById('result').textContent=this.value" />
        <div id="result"></div>
        <div role="row" data-id="file-123" ondblclick="this.textContent='Opened result'">Viewing Request</div>
        <input id="secret" type="password" name="passwd" value="hidden-secret" />
      </body></html>`,
      '/long': `<!doctype html><html><body><iframe src="/report"></iframe></body></html>`,
      '/report': `<!doctype html><html><body>
        <div style="height: 2200px">Long report</div>
        <p>${'x'.repeat(13_000)}</p><p>END OF LONG REPORT</p>
      </body></html>`,
    };
    const server = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(pages[request.url ?? '/'] ?? '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const loaded = nodeRequire('playwright-core') as {
      chromium: {
        executablePath(): string;
        launchPersistentContext(
          dir: string,
          options: { executablePath: string; headless: boolean; args: string[] },
        ): Promise<{
          pages(): ConversationPage[];
          newPage(): Promise<ConversationPage & { goto(url: string): Promise<unknown> }>;
          close(): Promise<void>;
        }>;
      };
    };
    const userDataDir = mkdtempSync(path.join(tmpdir(), 'rocket-browser-'));
    roots.push(userDataDir);
    const context = await loaded.chromium.launchPersistentContext(userDataDir, {
      executablePath: loaded.chromium.executablePath(),
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(`http://127.0.0.1:${port}/`);
      const browser = attachConversationBrowser(page, { allowPrivate: true });
      const snap = await browser.read();
      expect(snap).toContain('Workspace');
      expect(snap).toContain('#outer');
      expect(snap).toContain('Inner listing board');
      expect(snap).toContain('#inner-go');
      expect(snap).toContain('#city');
      expect(snap).toContain('[data-id="file-123"]');
      expect(snap).toContain('Viewing Request');
      expect(snap).toContain('password #secret');
      expect(snap).not.toContain('hidden-secret');

      const clicked = await browser.click({ selector: '#inner-go' });
      expect(clicked).toContain('Clicked');
      expect(await browser.read()).toContain('Inner listing board');

      const filled = await browser.fill('#city', 'Burnaby');
      expect(filled).toContain('Filled');
      expect(await browser.read()).toContain('Inner listing board');

      await expect(browser.fill('#city', 'Burnaby', true)).resolves.toContain('only available');
      await expect(browser.fill('#search', 'fixture search term', true)).resolves.toContain(
        'Searched',
      );
      await expect(browser.read()).resolves.toContain('fixture search term');
      await expect(
        browser.click({ selector: '[data-id="file-123"]', double: true }),
      ).resolves.toContain('Clicked');
      await expect(browser.read()).resolves.toContain('Opened result');

      await expect(browser.fill('#secret', 'nope')).resolves.toBe(
        'Password fields are not filled by Rocket.',
      );
      await expect(browser.fill('[name="passwd"]', 'nope')).resolves.toBe(
        'Password fields are not filled by Rocket.',
      );

      await page.goto(`http://127.0.0.1:${port}/long`);
      const frameUrl = `http://127.0.0.1:${port}/report`;
      const first = await browser.read({ frameUrl, offset: 0 });
      expect(first).toContain('offset 12000');
      const rest = await browser.read({ frameUrl, offset: 12_000 });
      expect(rest).toContain('END OF LONG REPORT');
      expect(rest).toContain('End of text.');
      expect(await browser.read({ frameUrl: 'https://example.com/unknown' })).toContain(
        'Frame not found',
      );
      await expect(browser.scroll('down', frameUrl)).resolves.toContain('Scrolled frame:');
      await expect(browser.scroll('up', frameUrl)).resolves.toContain('Scrolled frame:');
      const shot = await browser.screenshot();
      expect(shot.ok).toBe(true);
      if (!shot.ok) return;
      expect(shot.mediaType).toBe('image/jpeg');
      expect(shot.base64.startsWith('/9j/')).toBe(true);
      expect(shot.url).toContain(`127.0.0.1:${port}`);
      expect(shot.title.length).toBeGreaterThanOrEqual(0);
    } finally {
      await context.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('reads and clicks a deep same-origin frame beyond the old six-frame cap', async () => {
    const depth = 7;
    const pages: Record<string, string> = {
      '/': `<!doctype html><html><body>
        <h1>Outer shell</h1>
        <p>${'Navigation chrome. '.repeat(800)}</p>
        <iframe src="/f1"></iframe>
      </body></html>`,
    };
    for (let index = 1; index < depth; index += 1) {
      pages[`/f${index}`] =
        `<!doctype html><html><body><p>Shell ${index}</p><iframe src="/f${index + 1}"></iframe></body></html>`;
    }
    pages[`/f${depth}`] = `<!doctype html><html><body>
      <p>Deep report content XYZ</p>
      <button id="deep-go">Open report</button>
    </body></html>`;
    const server = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(pages[request.url ?? '/'] ?? '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const loaded = nodeRequire('playwright-core') as {
      chromium: {
        executablePath(): string;
        launchPersistentContext(
          dir: string,
          options: { executablePath: string; headless: boolean; args: string[] },
        ): Promise<{
          pages(): ConversationPage[];
          newPage(): Promise<ConversationPage & { goto(url: string): Promise<unknown> }>;
          close(): Promise<void>;
        }>;
      };
    };
    const userDataDir = mkdtempSync(path.join(tmpdir(), 'rocket-browser-'));
    roots.push(userDataDir);
    const context = await loaded.chromium.launchPersistentContext(userDataDir, {
      executablePath: loaded.chromium.executablePath(),
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(`http://127.0.0.1:${port}/`);
      const browser = attachConversationBrowser(page, { allowPrivate: true });
      let snap = await browser.read();
      for (
        let attempt = 0;
        attempt < 20 && !snap.includes('Deep report content XYZ');
        attempt += 1
      ) {
        await page.waitForTimeout(100);
        snap = await browser.read();
      }
      expect(page.frames().length).toBeGreaterThan(6);
      expect(snap).toContain('Deep report content XYZ');
      expect(snap).toContain('#deep-go');
      expect(snap.length).toBeLessThanOrEqual(16_000);

      const clicked = await browser.click({ selector: '#deep-go' });
      expect(clicked).toContain('Clicked');
      expect(await browser.read()).toContain('Deep report content XYZ');
    } finally {
      await context.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});

describe('Paragon PDF capture', () => {
  const hosts = ['bcres.paragonrels.com'];
  const bytes = Buffer.from('%PDF-1.7\n%%EOF');
  it('prints exact PDF bytes only on an explicitly authorized Paragon page', async () => {
    const page: ConversationPage = {
      ...throwingPage(),
      url: () => 'https://bcres.paragonrels.com/report',
      evaluate: async <T>() => true as T,
      pdf: async () => bytes,
    };
    const allowed = attachConversationBrowser(page, { authorizedSourceHosts: hosts });
    expect(await allowed.printPdf!('R3175014')).toEqual({
      ok: true,
      base64: bytes.toString('base64'),
    });
    expect(await attachConversationBrowser(page).printPdf!('R3175014')).toMatchObject({
      ok: false,
    });
    expect(
      await attachConversationBrowser(
        { ...page, url: () => 'https://example.com/' },
        {
          authorizedSourceHosts: hosts,
        },
      ).printPdf!('R3175014'),
    ).toMatchObject({ ok: false });
  });

  it('refuses an unverified listing, invalid/oversize file, or changed page', async () => {
    const page: ConversationPage = {
      ...throwingPage(),
      url: () => 'https://bcres.paragonrels.com/report',
      evaluate: async <T>() => false as T,
      pdf: async () => {
        throw new Error('should not print');
      },
    };
    expect(
      await attachConversationBrowser(page, { authorizedSourceHosts: hosts }).printPdf!('R3175014'),
    ).toMatchObject({ ok: false, error: expect.stringContaining('not verified') });
    for (const bytes of [Buffer.from('not PDF'), Buffer.alloc(4 * 1024 * 1024 + 1)]) {
      const invalid = { ...page, evaluate: async <T>() => true as T, pdf: async () => bytes };
      expect(
        await attachConversationBrowser(invalid, { authorizedSourceHosts: hosts }).printPdf!(
          'R3175014',
        ),
      ).toMatchObject({ ok: false });
    }
    let url = page.url();
    const changed = {
      ...page,
      url: () => url,
      evaluate: async <T>() => true as T,
      pdf: async () => {
        url = 'https://example.com/';
        return bytes;
      },
    };
    expect(
      await attachConversationBrowser(changed, { authorizedSourceHosts: hosts }).printPdf!(
        'R3175014',
      ),
    ).toMatchObject({ ok: false });
  });
});
