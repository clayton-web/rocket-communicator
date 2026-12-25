import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { attachConversationBrowser, type ConversationPage } from '../src/conversation-browser.js';

const nodeRequire = createRequire(import.meta.url);

function throwingPage(): ConversationPage {
  const fail = async () => {
    throw new Error('selector detached');
  };
  const locator = {
    click: fail,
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
  };
}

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
        <input id="secret" type="password" name="passwd" value="hidden-secret" />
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
      expect(snap).toContain('password #secret');
      expect(snap).not.toContain('hidden-secret');

      const clicked = await browser.click({ selector: '#inner-go' });
      expect(clicked).toContain('Inner listing board');

      const filled = await browser.fill('#city', 'Burnaby');
      expect(filled).toContain('Inner listing board');

      await expect(browser.fill('#secret', 'nope')).resolves.toBe(
        'Password fields are not filled by Rocket.',
      );
      await expect(browser.fill('[name="passwd"]', 'nope')).resolves.toBe(
        'Password fields are not filled by Rocket.',
      );
    } finally {
      await context.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
