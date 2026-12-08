// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { dropHeldApprovalSession } from '@/lib/core/ai-turn';
import { launchProductBrowser, openProductExecutionSession } from '@/lib/core/confined-session';
import type { BrowserSession } from '@/lib/core/ai-browser-adapter';
import { confirmTurn, performTurn } from '@/lib/core/turn-service';
import { AI_BROWSER_BUDGET, SYNTHETIC_AI_BROWSE_CAPABILITY } from '@/lib/core/rules';

const owner = { organizationId: 'org_ai', actorId: 'owner-1' };
const prices = { 'mock-planner': { inputUsdPerToken: 1e-8, outputUsdPerToken: 1e-8 } };
const coreDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../lib/core');

function listen(
  handler: http.RequestListener,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done, reject) => {
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}

describe('S2 correction guards', () => {
  it('does not read the test-only Chromium path from product code', () => {
    const files = readdirSync(coreDir).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const source = readFileSync(path.join(coreDir, name), 'utf8');
      expect(source, name).not.toContain('ROCKET_CORE_CHROMIUM_PATH');
    }
  });
});

describe('S2 active time and cancellation', () => {
  let db: TestDatabase;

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

  it('ignores a provider response that arrives after the abort and does not advance a step', async () => {
    const origin = 'http://127.0.0.1:9';
    const start = Date.now();
    let calls = 0;
    const tight = {
      ...SYNTHETIC_AI_BROWSE_CAPABILITY,
      budget: { ...AI_BROWSER_BUDGET, maxDurationMs: 40 },
    };
    const session: BrowserSession = {
      origin,
      async observe() {
        return {
          url: `${origin}/read`,
          path: '/read',
          untrustedText: 'page',
          elements: [],
          verificationText: 'alpha',
          formValues: [],
        };
      },
      async act() {},
      async close() {},
    };
    const result = await performTurn(
      {
        ...owner,
        idempotencyKey: 's2-late-provider',
        kind: 'run',
        targetUrl: `${origin}/read`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        registry: [tight],
        now: () => new Date(start),
        sessionFor: () => session,
        planner: (_prompt: string, signal?: AbortSignal) =>
          new Promise((resolve) => {
            calls += 1;
            const finish = () => resolve({ type: 'finish', claim: 'late-claim-should-not-apply' });
            if (signal?.aborted) finish();
            else signal?.addEventListener('abort', () => setTimeout(finish, 30), { once: true });
          }),
      },
    );
    expect(result.outcomeKind).toBe('outcome_uncertain');
    expect(result.status).not.toBe('completed');
    expect(calls).toBe(1);
    const execution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: result.requestId },
    });
    expect(execution.stepCount).toBe(0);
    expect(execution.errorClass).toBe('provider_uncertain');
    const commitment = await db.prisma.coreUsageRecord.findFirst({
      where: { executionId: execution.id, kind: 'ai_cost_commitment' },
    });
    expect(commitment?.commitmentState).toBe('uncertain');
  });

  it('times out a continuation on the remaining active budget and does not reset it', async () => {
    const origin = 'http://127.0.0.1:9';
    const start = Date.parse('2026-12-08T00:00:00.000Z');
    let advanced = false;
    let acceptAct = true;
    const submits = { n: 0 };
    const session: BrowserSession = {
      origin,
      async observe() {
        return {
          url: `${origin}/form`,
          path: '/form',
          untrustedText: 'form',
          elements: [
            {
              selector: '#save',
              role: 'button',
              accessibleName: 'Save',
              identity: 'save-1',
              formAction: '/done',
              formMethod: 'post',
              consequential: false,
            },
          ],
          verificationText: null,
          formValues: [],
        };
      },
      async act() {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        if (acceptAct) submits.n += 1;
      },
      async close() {},
    };
    const paused = await performTurn(
      {
        ...owner,
        idempotencyKey: 's2-remaining-budget',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        now: () => new Date(advanced ? start + 119_000 : start),
        sessionFor: () => session,
        planner: async () => {
          advanced = true;
          return { type: 'click', selector: '#save' };
        },
      },
    );
    expect(paused.status).toBe('awaiting_approval');
    const execution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: paused.requestId },
    });
    expect(execution.durationMs).toBe(119_000);
    const resumed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, now: () => new Date(start + 119_000) },
    );
    expect('conflict' in resumed).toBe(false);
    if ('conflict' in resumed) return;
    expect(resumed.outcomeKind).toBe('outcome_uncertain');
    acceptAct = false;
    expect(submits.n).toBe(0);
    const after = await db.prisma.coreExecution.findFirst({ where: { id: execution.id } });
    expect(after?.errorClass).toBe('budget_duration');
    expect(after?.durationMs).toBe(119_000);
  });

  it('refuses an expired approval and does not count the wait as active time', async () => {
    const origin = 'http://127.0.0.1:9';
    const submits = { n: 0 };
    const session: BrowserSession = {
      origin,
      async observe() {
        return {
          url: `${origin}/form`,
          path: '/form',
          untrustedText: 'form',
          elements: [
            {
              selector: '#save',
              role: 'button',
              accessibleName: 'Save',
              identity: 'save-1',
              formAction: '/done',
              formMethod: 'get',
              consequential: false,
            },
          ],
          verificationText: null,
          formValues: [],
        };
      },
      async act() {
        submits.n += 1;
      },
      async close() {},
    };
    const paused = await performTurn(
      {
        ...owner,
        idempotencyKey: 's2-approval-expiry',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => session,
        planner: async () => ({ type: 'click', selector: '#save' }),
      },
    );
    expect(paused.status).toBe('awaiting_approval');
    const before = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: paused.requestId },
    });
    const activeAtPause = before.durationMs ?? 0;
    expect(activeAtPause).toBeLessThan(60_000);
    const resumed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, now: () => new Date(Date.now() + 11 * 60_000) },
    );
    expect(resumed).toEqual({ conflict: true });
    expect(submits.n).toBe(0);
    const after = await db.prisma.coreExecution.findFirst({ where: { id: before.id } });
    expect(after?.durationMs).toBe(activeAtPause);
    expect(after?.status).toBe('awaiting_approval');
  });
});

describe('S2 product confinement', () => {
  it('blocks off-origin and same-origin WebSockets before any frame, and prevents adversarial requests', async (ctx) => {
    const executablePath = process.env.ROCKET_CORE_CHROMIUM_PATH;
    let browser: import('playwright-core').Browser;
    try {
      browser = await launchProductBrowser(executablePath ? { executablePath } : undefined);
    } catch (error) {
      ctx.skip(error instanceof Error ? error.message : 'chromium missing');
      return;
    }
    const sinkHits = { n: 0, upgrades: 0, bytes: 0, urls: [] as string[] };
    const sink = http.createServer((req, res) => {
      // The sandbox probes listening ports with this user agent. It is not the browser.
      if (req.headers['user-agent'] === 'cursor-port-probe') {
        res.writeHead(404);
        res.end();
        return;
      }
      sinkHits.n += 1;
      sinkHits.urls.push(
        `${req.method ?? ''} ${req.url ?? ''} ref=${req.headers.referer ?? ''} dest=${req.headers['sec-fetch-dest'] ?? ''}`,
      );
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('sink');
      void req;
    });
    sink.on('upgrade', (_req, socket) => {
      sinkHits.upgrades += 1;
      socket.on('data', (buf) => {
        sinkHits.bytes += buf.length;
      });
      socket.destroy();
    });
    const fixtureHits = { submitted: 0, upgrades: 0 };
    const fixture = http.createServer((req, res) => {
      const url = req.url ?? '/';
      if (url.startsWith('/submitted')) {
        fixtureHits.submitted += 1;
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<p data-core-verification>sent</p>');
        return;
      }
      if (url.startsWith('/bounce')) {
        res.writeHead(302, { location: `${sinkOrigin()}/landed` });
        res.end();
        return;
      }
      if (url === '/frame' || url.startsWith('/frame?')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<img src="${sinkOrigin()}/from-frame">`);
        return;
      }
      if (url.startsWith('/file')) {
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="x.txt"',
        });
        res.end('file');
        return;
      }
      if (url.startsWith('/form')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(
          '<!doctype html><form method="get" action="/submitted"><button id="get-go" type="submit">Save</button></form>',
        );
        return;
      }
      if (url.startsWith('/custom')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(
          `<!doctype html><div id="custom" role="button" onclick="fetch('${sinkOrigin()}/click')">Go</div>`,
        );
        return;
      }
      if (url.startsWith('/iframes')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(
          `<!doctype html><iframe src="${sinkOrigin()}/iframe"></iframe><iframe src="/frame"></iframe>`,
        );
        return;
      }
      if (url.startsWith('/blank')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(
          `<!doctype html><a id="blank" target="_blank" href="${sinkOrigin()}/blank">blank</a>`,
        );
        return;
      }
      if (url.startsWith('/download')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(
          `<!doctype html><a id="download" href="${sinkOrigin()}/file" download>download</a>`,
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><p data-core-verification>confined-token</p><p>clean</p>');
    });
    let sinkPort = 0;
    const sinkOrigin = () => `http://127.0.0.1:${sinkPort}`;
    await new Promise<void>((resolve) => sink.listen(0, '127.0.0.1', resolve));
    sinkPort = (sink.address() as AddressInfo).port;
    await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(fixture.address() as AddressInfo).port}`;
    fixture.on('upgrade', (_req, socket) => {
      fixtureHits.upgrades += 1;
      socket.destroy();
    });
    const attempt = async (
      label: string,
      pagePath: string,
      action: (session: Awaited<ReturnType<typeof openProductExecutionSession>>) => Promise<void>,
    ) => {
      const session = await openProductExecutionSession({
        targetUrl: `${origin}${pagePath}`,
        browser,
        actionTimeoutMs: 1_500,
      });
      try {
        await Promise.race([
          action(session).catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 2_000)),
        ]);
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(sinkHits.urls, label).toEqual([]);
        return session.blocked();
      } finally {
        await session.close();
      }
    };
    try {
      const frames = await attempt('iframes', '/iframes', async () => undefined);
      expect(frames.join('\n')).toContain('/iframe');
      expect(frames.join('\n')).toContain('/from-frame');

      const fetchBlocked = await attempt('fetch', '/clean', async (session) => {
        await session.runPageScript(`fetch(${JSON.stringify(`${sinkOrigin()}/fetch`)})`);
      });
      expect(fetchBlocked.join('\n')).toContain('/fetch');
      const xhrBlocked = await attempt('xhr', '/clean', async (session) => {
        await session.runPageScript(
          `var xhr = new XMLHttpRequest(); xhr.open('POST', ${JSON.stringify(`${sinkOrigin()}/xhr`)}); xhr.send('x');`,
        );
      });
      expect(xhrBlocked.join('\n')).toContain('/xhr');
      const beaconBlocked = await attempt('beacon', '/clean', async (session) => {
        await session.runPageScript(
          `navigator.sendBeacon(${JSON.stringify(`${sinkOrigin()}/beacon`)})`,
        );
      });
      expect(beaconBlocked.join('\n')).toContain('/beacon');
      const popupBlocked = await attempt('window.open', '/clean', async (session) => {
        await session.runPageScript(`window.open(${JSON.stringify(`${sinkOrigin()}/popup`)})`);
      });
      expect(popupBlocked.join('\n')).toContain('/popup');
      const submitBlocked = await attempt('form.submit', '/clean', async (session) => {
        await session.runPageScript(
          `var form = document.createElement('form'); form.method = 'post'; form.action = ${JSON.stringify(`${sinkOrigin()}/script-submit`)}; document.body.appendChild(form); form.submit();`,
        );
      });
      expect(submitBlocked.join('\n')).toContain('/script-submit');

      const blank = await attempt('target blank', '/blank', async (session) => {
        await session.act({ type: 'click', selector: '#blank' });
      });
      expect(blank.join('\n')).toContain('/blank');

      const download = await attempt('download', '/download', async (session) => {
        await session.act({ type: 'click', selector: '#download' });
      });
      expect(download.join('\n')).toContain('/file');

      const redirected = await attempt('http redirect', '/clean', async (session) => {
        await session.act({ type: 'navigate', url: `${origin}/bounce` });
      });
      expect(redirected.join('\n')).toContain('/landed');

      const moved = await attempt('js location', '/clean', async (session) => {
        await session.runPageScript(
          `location.href = ${JSON.stringify(`${sinkOrigin()}/js-location`)}`,
        );
      });
      expect(moved.join('\n')).toContain('/js-location');

      const sockets = await attempt('websockets', '/clean', async (session) => {
        await session.runPageScript(
          `new WebSocket(${JSON.stringify(`ws://127.0.0.1:${sinkPort}/socket`)});
         new WebSocket(${JSON.stringify(origin.replace('http', 'ws') + '/socket')});`,
        );
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
      expect(sinkHits.upgrades).toBe(0);
      expect(sinkHits.bytes).toBe(0);
      expect(fixtureHits.upgrades).toBe(0);
      const socketNotes = sockets.filter((entry) => entry.includes('/socket'));
      expect(socketNotes).toHaveLength(2);
      expect(socketNotes.some((entry) => entry.includes(`127.0.0.1:${sinkPort}`))).toBe(true);
      expect(socketNotes.some((entry) => entry.includes(origin.replace('http://', '')))).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(sinkHits.urls).toEqual([]);

      let bypass = 0;
      const database = await createOwnedDb();
      const paused = await performTurn(
        {
          ...owner,
          idempotencyKey: 's2-product-get',
          kind: 'run',
          targetUrl: `${origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: database.prisma,
          prices,
          productBrowser: browser,
          sessionFor: () => {
            bypass += 1;
            throw new Error('unconfined session');
          },
          planner: async () => ({ type: 'click', selector: '#get-go' }),
        },
      );
      expect(bypass).toBe(0);
      expect(paused.status).toBe('awaiting_approval');
      expect(fixtureHits.submitted).toBe(0);
      expect(sinkHits.urls).toEqual([]);
      expect(browser.contexts()).toHaveLength(1);
      const cancelled = await performTurn(
        {
          ...owner,
          idempotencyKey: 's2-product-cancel',
          kind: 'cancel',
          parentRequestId: paused.requestId,
        },
        { db: database.prisma, prices },
      );
      expect(cancelled.status).toBe('completed');
      expect(fixtureHits.submitted).toBe(0);
      expect(browser.contexts()).toHaveLength(0);
      const custom = await performTurn(
        {
          ...owner,
          idempotencyKey: 's2-product-custom',
          kind: 'run',
          targetUrl: `${origin}/custom`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: database.prisma,
          prices,
          productBrowser: browser,
          planner: async () => ({ type: 'click', selector: '#custom' }),
        },
      );
      expect(custom.status).toBe('awaiting_approval');
      expect(sinkHits.n).toBe(0);
      expect(browser.contexts()).toHaveLength(1);
      const customExecution = await database.prisma.coreExecution.findFirstOrThrow({
        where: { requestId: custom.requestId },
      });
      await dropHeldApprovalSession(customExecution.id);
      expect(browser.contexts()).toHaveLength(0);
      const lost = await confirmTurn(
        owner,
        {
          approvalId: custom.pendingApproval?.approvalId ?? '',
          actionHash: custom.pendingApproval?.actionHash ?? '',
        },
        { db: database.prisma, prices, productBrowser: browser },
      );
      expect('conflict' in lost).toBe(false);
      if ('conflict' in lost) return;
      expect(lost.outcomeKind).toBe('outcome_uncertain');
      expect(lost.errorClass).toBe('session_lost');
      expect(sinkHits.n).toBe(0);
      const finished = await performTurn(
        {
          ...owner,
          idempotencyKey: 's2-product-finish',
          kind: 'run',
          targetUrl: `${origin}/clean`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: database.prisma,
          prices,
          productBrowser: browser,
          planner: async () => ({ type: 'finish', claim: 'read' }),
        },
      );
      expect(finished.status).not.toBe('awaiting_approval');
      expect(browser.contexts()).toHaveLength(0);
      const failed = await performTurn(
        {
          ...owner,
          idempotencyKey: 's2-product-fail',
          kind: 'run',
          targetUrl: `${origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: database.prisma,
          prices,
          productBrowser: browser,
          planner: async () => {
            throw new Error('injected planner failure');
          },
        },
      );
      expect(failed.outcomeKind).toBe('outcome_uncertain');
      expect(browser.contexts()).toHaveLength(0);
    } finally {
      await new Promise<void>((resolve) => fixture.close(() => resolve()));
      await new Promise<void>((resolve) => sink.close(() => resolve()));
      await browser.close();
      await ownedDb?.close();
      setCoreIndexForTests(null);
      resetDbRuntimeForTests();
      delete process.env.CORE_ENABLED;
    }
  }, 90_000);
});

let ownedDb: TestDatabase | undefined;

async function createOwnedDb(): Promise<TestDatabase> {
  ownedDb = await createTestDatabase();
  setDbRuntimeForTests(dbRuntime as never);
  setCoreIndexForTests(dbIndex);
  process.env.CORE_ENABLED = 'true';
  return ownedDb;
}
