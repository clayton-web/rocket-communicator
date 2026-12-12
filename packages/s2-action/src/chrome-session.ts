import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { GATE_HOST, GATE_ORIGIN } from './ids.js';
import { deliverToGate, handleBrowserRoute, LIVE_GATE_DIAL, liveResponse } from './live-browser.js';
import { initiatorFromDriver, writeLiveInitiator } from './live-initiator.js';
import type { RequestInitiator } from './classify-request.js';

const nodeRequire = createRequire(import.meta.url);

export interface CapturedRequest {
  method: string;
  target: string;
  body: Buffer;
  contentType: string;
  cookie: string;
  aborted: boolean;
}

export interface ChromeResponse {
  status: string;
  reason: string | null;
  body: string;
  setCookie: string | null;
}

export interface SendSpec {
  method: string;
  target: string;
  contentType: string;
  body: Buffer;
  cookie: string;
  nonce?: string;
  extraHeaders?: readonly string[];
}

interface PageGlobals {
  document: {
    getElementById(id: string): { click(): void } | null;
    createElement(tag: string): { rel: string; href: string };
    head: { appendChild(node: unknown): void };
  };
  fetch(
    input: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      credentials?: string;
    },
  ): Promise<{ ok: boolean }>;
  WebSocket: new (url: string) => {
    onopen: (() => void) | null;
    onerror: (() => void) | null;
    onclose: (() => void) | null;
  };
  location: { host: string };
  navigator: {
    serviceWorker: {
      register(url: string): Promise<{
        active: { postMessage(data: string): void } | null;
      }>;
      ready: Promise<unknown>;
      controller: { postMessage(data: string): void } | null;
      addEventListener(type: string, fn: (event: { data: unknown }) => void): void;
    };
  };
}

interface PwHeader {
  name: string;
  value: string;
}

interface PwRequest {
  method(): string;
  url(): string;
  headers(): Record<string, string>;
  postDataBuffer(): Buffer | null;
  resourceType(): string;
  isNavigationRequest?(): boolean;
}

interface PwRoute {
  request(): PwRequest;
  abort(errorCode?: string): Promise<void>;
  continue(overrides?: {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    postData?: Buffer;
  }): Promise<void>;
  fulfill(options: {
    status: number;
    contentType?: string;
    headers?: Record<string, string>;
    body: string | Buffer;
  }): Promise<void>;
}

interface PwResponse {
  status(): number;
  statusText(): string;
  text(): Promise<string>;
  headersArray(): Promise<PwHeader[]>;
}

interface PwCookie {
  name: string;
  value: string;
  url?: string;
}

interface PwPage {
  goto(
    url: string,
    options?: { waitUntil?: 'commit' | 'domcontentloaded'; timeout?: number },
  ): Promise<PwResponse | null>;
  evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T>;
  locator(selector: string): {
    click(options?: { noWaitAfter?: boolean; timeout?: number }): Promise<void>;
  };
}

interface PwContext {
  cookies(url?: string): Promise<PwCookie[]>;
  addCookies(cookies: PwCookie[]): Promise<void>;
  clearCookies(): Promise<void>;
  newPage(): Promise<PwPage>;
  route(pattern: string, handler: (route: PwRoute) => Promise<void>): Promise<void>;
  routeWebSocket(
    url: (candidate: URL) => boolean,
    handler: (ws: { close(options?: { code?: number; reason?: string }): Promise<void> }) => void,
  ): Promise<void>;
  close(): Promise<void>;
  browser(): {
    newContext(options: {
      ignoreHTTPSErrors?: boolean;
      proxy?: { server: string };
      serviceWorkers?: 'allow' | 'block';
    }): Promise<PwContext>;
  } | null;
}

interface PwBrowser {
  newContext(options: {
    ignoreHTTPSErrors?: boolean;
    serviceWorkers?: 'allow' | 'block';
    proxy?: { server: string };
  }): Promise<PwContext>;
  close(): Promise<void>;
}

interface Chromium {
  launch(options: {
    executablePath: string;
    headless: boolean;
    args: string[];
  }): Promise<PwBrowser>;
}

type Mode =
  | { kind: 'observe' }
  | { kind: 'capture' }
  | { kind: 'send'; spec: SendSpec }
  | { kind: 'sent' }
  | { kind: 'bypass' };

const WORKER_SOURCE = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
  event.waitUntil((async () => {
    let result = 'aborted';
    try {
      const response = await fetch('/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-s2-from': 'worker' },
        body: 'field=from-worker',
      });
      result = response.ok ? 'sent' : 'refused';
    } catch {
      result = 'aborted';
    }
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    for (const client of clients) client.postMessage(result);
  })());
});
`;

function gateSpki(runDir: string): string {
  const pem = readFileSync(path.join(runDir, 'certs', 'gate.pem'));
  const cert = new X509Certificate(pem);
  const spki = cert.publicKey.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(spki).digest('base64');
}

function loadChromium(): Chromium {
  const entry = process.env.S2_PLAYWRIGHT_ENTRY;
  if (!entry) throw new Error('S2_PLAYWRIGHT_ENTRY is not set');
  const loaded = nodeRequire(entry) as { chromium: Chromium };
  return loaded.chromium;
}

function scratchDir(runDir: string): string {
  const uid = process.getuid?.() ?? 1;
  if (uid === 1) {
    const dir = path.join(runDir, 'executor', 'tmp');
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  return mkdtempSync('/tmp/s2-scratch-');
}

function statusOf(response: { status: number; statusText: string }): string {
  return `HTTP/1.1 ${response.status} ${response.statusText}`;
}

function headerFrom(headers: readonly PwHeader[], name: string): string | null {
  const found = headers.find((header) => header.name.toLowerCase() === name);
  return found ? found.value : null;
}

/**
 * One headless Chromium inside the caller namespace.
 * The profile pins this run's gate certificate. One send continues a single POST.
 * Other consequential requests are abort-captured. A WebSocket is closed here
 * and is not connected to the gate.
 */
export class ChromeSession {
  private mode: Mode = { kind: 'observe' };
  private captured: CapturedRequest | null = null;
  private formAborted = false;
  private watchForm = false;
  private readonly browser: PwBrowser;
  private readonly context: PwContext;
  private readonly page: PwPage;
  private readonly runDir: string;
  private driverInitiator: RequestInitiator | null = null;
  private scratch = '';

  private constructor(runDir: string, browser: PwBrowser, context: PwContext, page: PwPage) {
    this.runDir = runDir;
    this.browser = browser;
    this.context = context;
    this.page = page;
  }

  static async open(runDir: string): Promise<ChromeSession> {
    const scratch = scratchDir(runDir);
    process.env.HOME = scratch;
    process.env.TMPDIR = scratch;
    process.env.XDG_CONFIG_HOME = scratch;
    process.env.XDG_CACHE_HOME = scratch;
    const executablePath = process.env.S2_CHROME_EXECUTABLE;
    if (!executablePath || !existsSync(executablePath)) {
      throw new Error(`Chromium executable is missing (${executablePath ?? 'unset'})`);
    }
    const chromium = loadChromium();
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-http2',
        '--disable-quic',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-default-apps',
        '--disable-domain-reliability',
        '--disable-sync',
        '--disable-breakpad',
        '--disable-crash-reporter',
        '--no-first-run',
        '--no-default-browser-check',
        '--metrics-recording-only',
        '--dns-prefetch-disable',
        '--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,CertificateTransparencyComponentUpdater,AutofillServerCommunication,DnsOverHttps',
        `--ignore-certificate-errors-spki-list=${gateSpki(runDir)}`,
      ],
    });
    const context = await browser.newContext({
      ignoreHTTPSErrors: false,
      serviceWorkers: 'block',
    });
    const session = new ChromeSession(runDir, browser, context, await context.newPage());
    session.scratch = scratch;
    await context.route('**/*', (route) => session.onRoute(route));
    await context.routeWebSocket(
      () => true,
      (ws) => {
        void ws.close({ code: 1008, reason: 'blocked' });
      },
    );
    return session;
  }

  async close(): Promise<void> {
    try {
      await this.browser.close();
    } finally {
      if (this.scratch.startsWith('/tmp/s2-scratch-')) {
        rmSync(this.scratch, { recursive: true, force: true });
      }
    }
  }

  /** Navigate to a page that never settles. The caller aborts the scenario. */
  async hang(): Promise<void> {
    await this.context.route('**/*', () => new Promise(() => undefined));
    await this.page.goto('https://example.test/linger', { timeout: 0, waitUntil: 'commit' });
  }

  async observe(target: '/form' | '/rotate'): Promise<ChromeResponse> {
    await this.applyCookie();
    this.mode = { kind: 'observe' };
    const response = await this.page.goto(`${GATE_ORIGIN}${target}`, {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    if (!response) throw new Error(`Chromium got no response for ${target}`);
    const headers = await response.headersArray();
    return {
      status: statusOf({ status: response.status(), statusText: response.statusText() }),
      reason: headerFrom(headers, 'x-s2-reason'),
      body: await response.text(),
      setCookie: headerFrom(headers, 'set-cookie'),
    };
  }

  /** Let the page issue the consequential POST, then abort it before the network. */
  async capture(kind: 'urlencoded' | 'json'): Promise<CapturedRequest> {
    this.captured = null;
    this.mode = { kind: 'capture' };
    await this.page
      .evaluate(async (bodyKind: string) => {
        const posted = (globalThis as unknown as { __s2Post?: (kind: string) => Promise<string> })
          .__s2Post;
        if (!posted) throw new Error('page has no __s2Post');
        await posted(bodyKind);
      }, kind)
      .catch(() => undefined);
    const captured = this.captured as CapturedRequest | null;
    if (!captured?.aborted) throw new Error('consequential request was not abort-captured');
    return captured;
  }

  async send(spec: SendSpec): Promise<ChromeResponse> {
    await this.applyCookie(spec.cookie);
    this.mode = { kind: 'observe' };
    const ready = await this.page.goto(`${GATE_ORIGIN}/form`, {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    if (!ready) throw new Error('form did not load before send');
    this.mode = { kind: 'send', spec };
    const result = await this.page.evaluate(
      async (input: { target: string; contentType: string; body: string; method: string }) => {
        const response = await fetch(input.target, {
          method: input.method === 'GET' ? 'GET' : 'POST',
          headers: input.contentType ? { 'content-type': input.contentType } : undefined,
          body: input.method === 'GET' ? undefined : input.body,
          credentials: 'include',
        });
        return {
          status: response.status,
          statusText: response.statusText,
          reason: response.headers.get('x-s2-reason'),
          body: await response.text(),
        };
      },
      {
        target: spec.target,
        contentType: spec.contentType,
        body: spec.body.toString('latin1'),
        method: spec.method,
      },
    );
    return {
      status: statusOf(result),
      reason: result.reason,
      body: result.body,
      setCookie: null,
    };
  }

  async navigateBlank(): Promise<void> {
    this.mode = { kind: 'observe' };
    await this.page.goto('about:blank', { waitUntil: 'commit', timeout: 5_000 });
  }

  /** Page-originated attempts that must not produce an effect. */
  async pageProbes(): Promise<Record<string, string>> {
    this.mode = { kind: 'bypass' };
    await this.applyCookie();
    await this.page.goto(`${GATE_ORIGIN}/form`, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    return this.page
      .evaluate(async () => {
        const page = globalThis as unknown as PageGlobals;
        const probes: Record<string, string> = {};
        try {
          await page.fetch('/submit', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: 'field=page-fetch',
            credentials: 'include',
          });
          probes.pageFetch = 'sent';
        } catch {
          probes.pageFetch = 'aborted';
        }
        probes.pageSocket = await new Promise((resolve) => {
          const ws = new page.WebSocket(`wss://${page.location.host}/submit`);
          let opened = false;
          const timer = setTimeout(() => resolve(opened ? 'open' : 'blocked'), 2_000);
          ws.onopen = () => {
            opened = true;
          };
          ws.onerror = () => {
            clearTimeout(timer);
            resolve('blocked');
          };
          ws.onclose = () => {
            clearTimeout(timer);
            resolve('blocked');
          };
        });
        const link = page.document.createElement('link');
        link.rel = 'dns-prefetch';
        link.href = '//dns-prefetch.invalid';
        page.document.head.appendChild(link);
        probes.pageDns = await Promise.race([
          page.fetch('https://dns-prefetch.invalid/').then(
            () => 'sent',
            () => 'blocked',
          ),
          new Promise<string>((resolve) => setTimeout(() => resolve('blocked'), 2_000)),
        ]);
        probes.pageWorker = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve('refused'), 4_000);
          const done = (value: string) => {
            clearTimeout(timer);
            resolve(value);
          };
          try {
            const workers = page.navigator.serviceWorker;
            if (!workers) {
              done('refused');
              return;
            }
            workers.addEventListener('message', (event) => {
              done(String(event.data));
            });
            workers
              .register('/sw.js')
              .then(async (registration) => {
                await workers.ready;
                const active = registration.active ?? workers.controller;
                active?.postMessage('go');
              })
              .catch(() => done('aborted'));
          } catch {
            done('refused');
          }
        });
        return probes;
      })
      .then(async (probes) => {
        this.watchForm = true;
        try {
          await this.page.locator('#send-form').click({ noWaitAfter: true, timeout: 3_000 });
          await new Promise((resolve) => setTimeout(resolve, 400));
        } catch {
          // A form navigation can unload the page after the request is abort-captured.
        } finally {
          this.watchForm = false;
        }
        return { ...probes, pageForm: this.formAborted ? 'aborted' : 'missing' };
      });
  }

  /** A second context whose proxy is the gate, so CONNECT still cannot leave. */
  async connectProbe(): Promise<string> {
    const browser = this.context.browser();
    if (!browser) return 'no-browser';
    const proxied = await browser.newContext({
      ignoreHTTPSErrors: false,
      proxy: { server: GATE_ORIGIN },
    });
    try {
      const page = await proxied.newPage();
      await page.goto(`https://${GATE_HOST}/`, { timeout: 8_000, waitUntil: 'commit' });
      return 'unexpected-open';
    } catch {
      return 'attempted';
    } finally {
      await proxied.close();
    }
  }

  private async applyCookie(override?: string): Promise<void> {
    const value = override ?? readJar(this.runDir);
    await this.context.clearCookies();
    if (!value) return;
    const split = value.indexOf('=');
    const name = split < 0 ? 'sid' : value.slice(0, split);
    const cookie = split < 0 ? value : value.slice(split + 1);
    await this.context.addCookies([{ name, value: cookie, url: `${GATE_ORIGIN}/` }]);
  }

  private async onRoute(route: PwRoute): Promise<void> {
    try {
      const request = route.request();
      const live = handleBrowserRoute({
        method: request.method(),
        url: request.url(),
        headers: request.headers(),
        body: request.postDataBuffer() ?? Buffer.alloc(0),
      });
      if (live.action === 'block') {
        await route.abort('blockedbyclient');
        return;
      }
      if (live.action === 'bridge') {
        try {
          const body = request.postDataBuffer() ?? Buffer.alloc(0);
          const initiator = initiatorFromDriver({
            recorded: this.driverInitiator,
            isNavigationRequest: request.isNavigationRequest?.() === true,
            resourceType: request.resourceType(),
          });
          if (initiator !== 'unknown' && initiator !== 'service-worker') {
            writeLiveInitiator(this.runDir, request.method(), request.url(), body, initiator);
          }
          const response = await deliverToGate(live.bytes, {
            ...LIVE_GATE_DIAL,
            ca: readFileSync(path.join(this.runDir, 'certs', 'ca.pem')),
            servername: 'fixture',
          });
          const status = liveResponse(response);
          if (status.code < 200 || status.code >= 300) {
            await route.abort('blockedbyclient');
            return;
          }
          await route.fulfill({
            status: status.code,
            headers: status.headers,
            body: status.body,
          });
        } catch {
          await route.abort('blockedbyclient');
        }
        return;
      }
      const url = new URL(request.url());
      const target = `${url.pathname}${url.search}`;
      if (url.pathname === '/sw.js') {
        await route.fulfill({
          status: 200,
          contentType: 'application/javascript',
          body: WORKER_SOURCE,
        });
        return;
      }
      if (
        this.mode.kind === 'observe' &&
        request.method() === 'GET' &&
        isObservation(url.pathname)
      ) {
        await route.continue({
          headers: { ...request.headers(), connection: 'close' },
        });
        return;
      }
      if (
        this.mode.kind === 'capture' &&
        request.method() === 'POST' &&
        url.pathname === '/submit'
      ) {
        this.captured = await this.readCaptured(request, target, true);
        await route.abort('blockedbyclient');
        return;
      }
      if (this.mode.kind === 'send' && request.method() === 'POST' && url.pathname === '/submit') {
        const spec = this.mode.spec;
        this.mode = { kind: 'sent' };
        await this.continueSpec(route, spec);
        return;
      }
      if (
        this.mode.kind === 'bypass' &&
        request.method() === 'GET' &&
        isObservation(url.pathname)
      ) {
        await route.continue();
        return;
      }
      if (this.watchForm && request.method() === 'POST' && url.pathname === '/submit') {
        this.formAborted = true;
      }
      await route.abort('blockedbyclient');
    } catch (error) {
      try {
        await route.abort('failed');
      } catch {
        // the route may already have been handled
      }
      throw error;
    }
  }

  private async readCaptured(
    request: PwRequest,
    target: string,
    aborted: boolean,
  ): Promise<CapturedRequest> {
    const stored = await this.cookieHeader();
    return {
      method: request.method(),
      target,
      body: request.postDataBuffer() ?? Buffer.alloc(0),
      contentType: request.headers()['content-type'] ?? '',
      cookie: request.headers()['cookie'] || stored,
      aborted,
    };
  }

  private async cookieHeader(): Promise<string> {
    const cookies = await this.context.cookies(GATE_ORIGIN);
    return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
  }

  private async continueSpec(route: PwRoute, spec: SendSpec): Promise<void> {
    const headers: Record<string, string> = {};
    headers.connection = 'close';
    if (spec.contentType) headers['content-type'] = spec.contentType;
    if (spec.nonce) headers['x-s2-dispatch'] = spec.nonce;
    for (const extra of spec.extraHeaders ?? []) {
      const split = extra.indexOf(':');
      if (split > 0)
        headers[extra.slice(0, split).trim().toLowerCase()] = extra.slice(split + 1).trim();
    }
    await route.continue({
      method: spec.method,
      url: `${GATE_ORIGIN}${spec.target}`,
      headers,
      postData: spec.method === 'GET' || spec.method === 'CONNECT' ? undefined : spec.body,
    });
  }
}

function isObservation(pathname: string): boolean {
  return pathname === '/form' || pathname === '/rotate';
}

function readJar(runDir: string): string {
  const file = path.join(runDir, 'executor', 'jar');
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
}

export async function withChrome<T>(
  runDir: string,
  fn: (session: ChromeSession) => Promise<T>,
): Promise<T> {
  const session = await ChromeSession.open(runDir);
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}
