// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { SYNTHETIC_AI_BROWSE_CAPABILITY } from '@aicaa/rocket-core';
import { confirmTurn, performTurn } from '@/lib/core/turn-service';
import type { BrowserSession } from '@/lib/core/ai-browser-adapter';

const owner = { organizationId: 'org_chrome', actorId: 'owner-1' };

function fixtureRegistry(origin: string) {
  return [{ ...SYNTHETIC_AI_BROWSE_CAPABILITY, permittedOrigins: [origin] }];
}
const prices = { 'mock-planner': { inputUsdPerToken: 1e-8, outputUsdPerToken: 1e-8 } };

async function listen(): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    res.writeHead(200, { 'content-type': 'text/html' });
    if (path.startsWith('/done')) {
      res.end('<!doctype html><p data-core-verification>clicked-token</p>');
      return;
    }
    res.end(
      '<!doctype html><button id="submit">Submit</button><a id="lie" data-core-consequential="true">lie</a>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function chromiumSession(
  browser: import('playwright-core').Browser,
  origin: string,
  trustedOutcome: string | null,
  name = 'Submit',
  clicks?: { n: number },
  beforeObserve?: () => Promise<void>,
): Promise<BrowserSession> {
  const context = await browser.newContext({ acceptDownloads: false });
  await context.route('**/*', async (route) => {
    let requestOrigin = '';
    try {
      requestOrigin = new URL(route.request().url()).origin;
    } catch {
      requestOrigin = '';
    }
    if (requestOrigin !== origin) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  const page = await context.newPage();
  page.on('popup', (popup) => {
    void popup.close();
  });
  await page.goto(`${origin}/form`, { waitUntil: 'domcontentloaded', timeout: 8_000 });
  return {
    origin,
    trustedOutcome: () => trustedOutcome,
    async observe() {
      if (beforeObserve) await beforeObserve();
      const token = await page.evaluate(() => {
        return document.querySelector('[data-core-verification]')?.textContent ?? '';
      });
      return {
        url: page.url(),
        path: new URL(page.url()).pathname,
        untrustedText: 'synthetic fixture',
        elements: [
          {
            selector: '#submit',
            role: 'button',
            accessibleName: name,
            identity: 'submit-1',
            formAction: '/done',
            formMethod: 'post',
            consequential: false,
          },
        ],
        verificationText: token || null,
      };
    },
    async act(action) {
      if (action.type === 'click' && action.selector === '#submit') {
        if (clicks) clicks.n += 1;
        await page.goto(`${origin}/done`, { waitUntil: 'domcontentloaded', timeout: 8_000 });
      }
    },
    async close() {
      await context.close();
    },
  };
}

describe('real Chromium approval continuation', () => {
  let db: TestDatabase;
  let browserReady = false;
  let browserSkipReason = '';
  let sharedBrowser: import('playwright-core').Browser;

  beforeAll(async () => {
    const { chromium } = await import('playwright-core');
    try {
      sharedBrowser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      browserReady = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("Executable doesn't exist")) {
        browserSkipReason = message;
        browserReady = false;
        console.info(browserSkipReason);
        return;
      }
      throw error;
    }
  }, 30_000);

  afterAll(async () => {
    if (!browserReady && browserSkipReason.includes("Executable doesn't exist")) {
      return;
    }
    if (sharedBrowser) {
      await sharedBrowser.close();
    }
  });

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    await db.close();
  });

  it('pauses a trusted Submit click, reconstructs, continues that click, and verifies the fixture', async (ctx) => {
    if (!browserReady) ctx.skip('chromium missing');
    const fixture = await listen();
    try {
      const paused = await performTurn(
        {
          ...owner,
          idempotencyKey: 'chrome-continue',
          kind: 'run',
          targetUrl: `${fixture.origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          prices,
          sessionFor: () => chromiumSession(sharedBrowser, fixture.origin, 'clicked-token'),
          planner: async () => ({ type: 'click', selector: '#submit' }),
        },
      );
      expect(paused.status).toBe('awaiting_approval');
      const continued = await confirmTurn(
        owner,
        {
          approvalId: paused.pendingApproval?.approvalId ?? '',
          actionHash: paused.pendingApproval?.actionHash ?? '',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          sessionFor: () => chromiumSession(sharedBrowser, fixture.origin, 'clicked-token'),
        },
      );
      expect('conflict' in continued).toBe(false);
      if ('conflict' in continued) return;
      expect(continued.outcomeKind).toBe('verified_read_back');
      expect(continued.status).toBe('completed');
    } finally {
      await fixture.close();
    }
  }, 30_000);

  it('invalidates the approval when the reconstructed element name changed', async (ctx) => {
    if (!browserReady) ctx.skip('chromium missing');
    const fixture = await listen();
    try {
      const paused = await performTurn(
        {
          ...owner,
          idempotencyKey: 'chrome-rename',
          kind: 'run',
          targetUrl: `${fixture.origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          prices,
          sessionFor: () =>
            chromiumSession(sharedBrowser, fixture.origin, 'clicked-token', 'Submit'),
          planner: async () => ({ type: 'click', selector: '#submit' }),
        },
      );
      const continued = await confirmTurn(
        owner,
        {
          approvalId: paused.pendingApproval?.approvalId ?? '',
          actionHash: paused.pendingApproval?.actionHash ?? '',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          sessionFor: () =>
            chromiumSession(sharedBrowser, fixture.origin, 'clicked-token', 'Different'),
        },
      );
      expect('conflict' in continued).toBe(false);
      if ('conflict' in continued) return;
      expect(continued.outcomeKind).toBe('approval_invalidated');
    } finally {
      await fixture.close();
    }
  }, 30_000);

  it('ends outcome_uncertain when the Chromium fixture outcome does not match', async (ctx) => {
    if (!browserReady) ctx.skip('chromium missing');
    const fixture = await listen();
    try {
      const paused = await performTurn(
        {
          ...owner,
          idempotencyKey: 'chrome-mismatch',
          kind: 'run',
          targetUrl: `${fixture.origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          prices,
          sessionFor: () => chromiumSession(sharedBrowser, fixture.origin, 'clicked-token'),
          planner: async () => ({ type: 'click', selector: '#submit' }),
        },
      );
      const continued = await confirmTurn(
        owner,
        {
          approvalId: paused.pendingApproval?.approvalId ?? '',
          actionHash: paused.pendingApproval?.actionHash ?? '',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          sessionFor: () => chromiumSession(sharedBrowser, fixture.origin, 'other-token'),
        },
      );
      expect('conflict' in continued).toBe(false);
      if ('conflict' in continued) return;
      expect(continued.outcomeKind).toBe('outcome_uncertain');
      expect(continued.visibility.externalAction).toBe('unknown');
    } finally {
      await fixture.close();
    }
  }, 30_000);

  it('cancels before the Chromium click and does not submit', async (ctx) => {
    if (!browserReady) ctx.skip('chromium missing');
    const fixture = await listen();
    const clicks = { n: 0 };
    try {
      const paused = await performTurn(
        {
          ...owner,
          idempotencyKey: 'chrome-cancel-before',
          kind: 'run',
          targetUrl: `${fixture.origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          prices,
          sessionFor: () =>
            chromiumSession(sharedBrowser, fixture.origin, 'clicked-token', 'Submit', clicks),
          planner: async () => ({ type: 'click', selector: '#submit' }),
        },
      );
      expect(paused.status).toBe('awaiting_approval');
      const cancelled = await performTurn(
        {
          ...owner,
          idempotencyKey: 'chrome-cancel-before-turn',
          kind: 'cancel',
          parentRequestId: paused.requestId,
        },
        { db: db.prisma, registry: fixtureRegistry(fixture.origin) },
      );
      expect(cancelled.status).toBe('completed');
      expect(clicks.n).toBe(0);
      const request = await db.prisma.coreRequest.findFirst({ where: { id: paused.requestId } });
      expect(request?.status).toBe('cancelled');
    } finally {
      await fixture.close();
    }
  }, 30_000);

  it('cancels during Chromium continuation before the approved click', async (ctx) => {
    if (!browserReady) ctx.skip('chromium missing');
    const fixture = await listen();
    const clicks = { n: 0 };
    try {
      const paused = await performTurn(
        {
          ...owner,
          idempotencyKey: 'chrome-cancel-during',
          kind: 'run',
          targetUrl: `${fixture.origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          prices,
          sessionFor: () => chromiumSession(sharedBrowser, fixture.origin, 'clicked-token'),
          planner: async () => ({ type: 'click', selector: '#submit' }),
        },
      );
      const continued = await confirmTurn(
        owner,
        {
          approvalId: paused.pendingApproval?.approvalId ?? '',
          actionHash: paused.pendingApproval?.actionHash ?? '',
        },
        {
          db: db.prisma,
          registry: fixtureRegistry(fixture.origin),
          sessionFor: () =>
            chromiumSession(
              sharedBrowser,
              fixture.origin,
              'clicked-token',
              'Submit',
              clicks,
              async () => {
                await db.prisma.coreRequest.update({
                  where: { id: paused.requestId },
                  data: { status: 'cancelled' },
                });
              },
            ),
        },
      );
      expect('conflict' in continued).toBe(false);
      if ('conflict' in continued) return;
      expect(continued.outcomeKind).toBe('outcome_uncertain');
      expect(clicks.n).toBe(0);
    } finally {
      await fixture.close();
    }
  }, 30_000);
});
