import {
  createServer,
  request as forwardRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'node:net';

import { BROWSER_ACTION_TIMEOUT_MS } from '@/lib/core/rules';
import type { BrowserObservation, BrowserSession, FormValue } from './ai-browser-adapter';
import type { PlannerAction, PlannerElement } from '@/lib/core/rules';

type PlaywrightBrowser = import('playwright-core').Browser;
type PlaywrightContext = import('playwright-core').BrowserContext;
type PlaywrightPage = import('playwright-core').Page;

export interface ConfinedSession extends BrowserSession {
  readonly blocked: () => readonly string[];
  /** Page-context fetch used to prove confinement. The result is not stored. */
  probe(url: string): Promise<string>;
  runPageScript(source: string): Promise<void>;
}

const PRODUCT_BROWSER_ARGS = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-sync',
  '--no-pings',
  '--disable-features=OptimizationHints,InterestFeedContentSuggestions',
] as const;

/**
 * Launches the browser used for a local synthetic Core execution.
 * Callers pass an executable path explicitly. This function does not read
 * environment variables.
 */
export async function launchProductBrowser(options?: {
  readonly executablePath?: string;
}): Promise<PlaywrightBrowser> {
  const { chromium } = await import('playwright-core');
  return chromium.launch({
    headless: true,
    args: [...PRODUCT_BROWSER_ARGS],
    ...(options?.executablePath ? { executablePath: options.executablePath } : {}),
  });
}

/**
 * The only product constructor for a Core browser session.
 * It always returns a confined loopback session and does not read test-only
 * environment variables.
 */
export async function openProductExecutionSession(input: {
  readonly targetUrl: string;
  readonly browser: PlaywrightBrowser;
  readonly actionTimeoutMs?: number;
}): Promise<ConfinedSession> {
  let url: URL;
  try {
    url = new URL(input.targetUrl);
  } catch {
    throw new Error('origin');
  }
  if (url.protocol !== 'http:' || (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')) {
    throw new Error('origin');
  }
  if (url.username !== '' || url.password !== '') throw new Error('origin');
  return openConfinedSession({
    browser: input.browser,
    origin: url.origin,
    path: `${url.pathname}${url.search}`,
    actionTimeoutMs: input.actionTimeoutMs,
  });
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * Forwards only same-origin HTTP. Off-origin requests, including browser-process
 * probes that never enter the page route, are refused without a connection.
 * WebSocket upgrades are refused for every origin.
 */
function startConfinementProxy(
  origin: string,
  deny: (target: string) => void,
): Promise<{ server: string; close: () => Promise<void> }> {
  const allowed = new URL(origin);
  const proxy = createServer((req: IncomingMessage, res: ServerResponse) => {
    const raw = req.url ?? '';
    if (req.headers.upgrade) {
      if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('ws'))
        deny(raw);
      res.writeHead(403);
      res.end();
      return;
    }
    let target: URL;
    try {
      target = new URL(raw);
    } catch {
      res.writeHead(403);
      res.end();
      return;
    }
    if (target.origin !== allowed.origin || target.protocol !== 'http:') {
      deny(raw);
      res.writeHead(403);
      res.end();
      return;
    }
    const headers: Record<string, string | string[] | undefined> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(name)) headers[name] = value;
    }
    delete headers.host;
    const upstream = forwardRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: req.method,
        headers,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
  });
  proxy.on('connect', (_req, socket: Socket) => {
    socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
  });
  return new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', () => {
      const port = (proxy.address() as AddressInfo).port;
      resolve({
        server: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            proxy.close(() => done());
          }),
      });
    });
  });
}

/**
 * Product Chromium session confined to one exact origin (scheme, host, and port).
 * Navigation, redirects, subresources, frames, and other network requests are
 * aborted off-origin. Every WebSocket is blocked before a server frame.
 * Popups are closed.
 * Service workers are blocked, downloads are off, dialogs are dismissed.
 * A blocked attempt is recorded and the loop stops.
 */
export async function openConfinedSession(input: {
  readonly browser: PlaywrightBrowser;
  readonly origin: string;
  readonly path: string;
  readonly actionTimeoutMs?: number;
}): Promise<ConfinedSession> {
  const origin = new URL(input.origin).origin;
  const timeout = input.actionTimeoutMs ?? BROWSER_ACTION_TIMEOUT_MS;
  const blocked: string[] = [];
  const note = (kind: string, target: string) => {
    blocked.push(`${kind} ${target}`.slice(0, 300));
  };
  const allowed = (raw: string): boolean => {
    try {
      return new URL(raw).origin === origin;
    } catch {
      return false;
    }
  };

  const proxy = await startConfinementProxy(origin, (target) => note('proxy', target));
  let context: PlaywrightContext;
  try {
    context = await input.browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      proxy: { server: proxy.server },
    });
  } catch (error) {
    await proxy.close();
    throw error;
  }
  let page!: PlaywrightPage;
  try {
    await context.route('**/*', async (route) => {
      const target = route.request().url();
      if (!allowed(target)) {
        note(route.request().resourceType() || 'request', target);
        await route.abort('blockedbyclient');
        return;
      }
      await route.continue();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      note('websocket', socket.url());
      void socket.close({ code: 1008, reason: 's2-websockets-blocked' });
    });
    await context.exposeBinding('__coreConfinementNote', (_source, value: unknown) => {
      note('prevented', String(value).slice(0, 300));
    });
    await context.addInitScript(() => {
      const notify = (value: string) => {
        const binding = (
          window as unknown as { __coreConfinementNote?: (next: string) => Promise<unknown> }
        ).__coreConfinementNote;
        if (binding) void binding(value);
      };
      window.open = (url?: string | URL) => {
        notify(String(url ?? ''));
        return null;
      };
      const nativeAddEventListener = EventTarget.prototype.addEventListener;
      let installingGuard = false;
      EventTarget.prototype.addEventListener = function addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        if (!installingGuard && type === 'click') {
          if (this === document || this === window || this === document.documentElement) {
            document.documentElement.dataset.coreDelegatedClick = '1';
          } else if (this instanceof Element) {
            this.setAttribute('data-core-click-listener', '1');
          }
        }
        return nativeAddEventListener.call(this, type, listener, options);
      };
      class BlockedWebSocket {
        readonly url: string;
        readonly readyState = 3;
        constructor(url: string | URL) {
          this.url = String(url);
          notify(this.url);
        }
        close(): void {}
        send(): void {}
        addEventListener(): void {}
        removeEventListener(): void {}
      }
      window.WebSocket = BlockedWebSocket as unknown as typeof WebSocket;
      const nativeSubmit = HTMLFormElement.prototype.submit;
      HTMLFormElement.prototype.submit = function submit() {
        let action: URL;
        try {
          action = new URL(this.action, location.href);
        } catch {
          return nativeSubmit.call(this);
        }
        if (action.origin !== location.origin) {
          notify(action.href);
          return;
        }
        return nativeSubmit.call(this);
      };
      installingGuard = true;
      document.addEventListener(
        'click',
        (event) => {
          const node = event.target instanceof Element ? event.target.closest('a') : null;
          if (!(node instanceof HTMLAnchorElement)) return;
          let destination: URL;
          try {
            destination = new URL(node.href);
          } catch {
            return;
          }
          if (destination.origin === location.origin) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          notify(node.href);
        },
        true,
      );
      document.addEventListener(
        'submit',
        (event) => {
          const form = event.target;
          if (!(form instanceof HTMLFormElement)) return;
          let action: URL;
          try {
            action = new URL(form.action, location.href);
          } catch {
            return;
          }
          if (action.origin === location.origin) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          notify(action.href);
        },
        true,
      );
      installingGuard = false;
    });
    page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);
    context.on('page', (extra) => {
      if (extra === page) return;
      note('popup', extra.url() || 'popup');
      void extra.close();
    });
    page.on('popup', (popup) => {
      note('popup', popup.url() || 'popup');
      void popup.close();
    });
    page.on('dialog', (dialog) => {
      note('dialog', dialog.type());
      void dialog.dismiss();
    });
    page.on('download', (download) => {
      note('download', download.url());
      void download.cancel();
    });
    await page.goto(`${origin}${input.path}`, { waitUntil: 'domcontentloaded', timeout });
  } catch (error) {
    await context.close();
    await proxy.close();
    throw error;
  }

  const session: ConfinedSession = {
    origin,
    blocked: () => blocked.slice(),
    confinementViolation: () => {
      try {
        if (new URL(page.url()).origin !== origin) return blocked[0] ?? 'origin';
      } catch {
        return blocked[0] ?? 'origin';
      }
      return (
        blocked.find((entry) => entry.startsWith('navigate ') || entry.startsWith('popup ')) ?? null
      );
    },
    async runPageScript(source: string): Promise<void> {
      await page.evaluate((code) => {
        const run = new Function(code);
        run();
      }, source);
    },
    async probe(url: string): Promise<string> {
      return page.evaluate(async (target) => {
        try {
          const response = await fetch(target);
          return await response.text();
        } catch {
          return 'blocked';
        }
      }, url);
    },
    trustedOutcome: () => null,
    async observe(): Promise<BrowserObservation> {
      const observed = await page.evaluate(() => {
        const elements: Array<{
          selector: string;
          role: string;
          accessibleName: string;
          identity: string;
          formAction: string | null;
          formMethod: string | null;
          scriptEffect: 'none' | 'mutating' | 'ambiguous';
        }> = [];
        const delegated = document.documentElement.dataset.coreDelegatedClick === '1';
        const nodes = document.querySelectorAll(
          'a, button, input, select, textarea, [role="button"], [onclick], [data-core-click-listener], [id]',
        );
        nodes.forEach((node, index) => {
          const element = node as HTMLElement;
          const tag = element.tagName;
          const input = element as HTMLInputElement;
          const form =
            'form' in element && element.form instanceof HTMLFormElement
              ? element.form
              : element.closest('form');
          const explicitRole = element.getAttribute('role');
          let role = 'text';
          if (explicitRole === 'button') role = 'button';
          else if (tag === 'A') role = 'link';
          else if (
            tag === 'BUTTON' ||
            (tag === 'INPUT' && (input.type === 'submit' || input.type === 'button'))
          ) {
            role = 'button';
          } else if (tag === 'SELECT') role = 'select';
          else if (tag === 'TEXTAREA' || tag === 'INPUT') role = 'textbox';
          else if (
            element.hasAttribute('onclick') ||
            element.hasAttribute('data-core-click-listener')
          ) {
            role = 'custom';
          }
          const onclick = element.getAttribute('onclick');
          const href = tag === 'A' ? element.getAttribute('href') : null;
          let scriptEffect: 'none' | 'mutating' | 'ambiguous' = 'none';
          if (onclick || element.hasAttribute('data-core-click-listener'))
            scriptEffect = 'mutating';
          else if (href === '#' || href === '') scriptEffect = 'ambiguous';
          else if (delegated && tag !== 'A') scriptEffect = 'ambiguous';
          const id = element.id;
          elements.push({
            selector: id ? `#${CSS.escape(id)}` : `[data-s2-index="${index}"]`,
            role,
            accessibleName: (
              element.getAttribute('aria-label') ||
              element.textContent ||
              element.getAttribute('value') ||
              ''
            )
              .trim()
              .slice(0, 200),
            identity: id || `${tag}-${index}`,
            formAction: form ? form.getAttribute('action') : null,
            formMethod: form ? form.getAttribute('method') || 'get' : null,
            scriptEffect,
          });
        });
        const formValues: Array<{ name: string; value: string }> = [];
        document.querySelectorAll('form').forEach((form) => {
          const data = new FormData(form);
          for (const [name, value] of data.entries()) {
            if (typeof value === 'string') formValues.push({ name, value });
          }
        });
        const token = document.querySelector('[data-core-verification]')?.textContent ?? '';
        return {
          elements,
          formValues,
          text: document.body?.innerText ?? '',
          token,
        };
      });
      const url = page.url();
      const elements: PlannerElement[] = observed.elements.map((element) => ({
        ...element,
        consequential: false,
      }));
      const formValues: FormValue[] = observed.formValues;
      return {
        url,
        path: new URL(url).pathname,
        untrustedText: observed.text,
        elements,
        verificationText: observed.token || null,
        formValues,
      };
    },
    async act(action: PlannerAction): Promise<void> {
      if (blocked.length > 0) {
        throw new Error('confinement');
      }
      if (action.type === 'navigate') {
        if (!allowed(action.url)) {
          note('navigate', action.url);
          throw new Error('origin');
        }
        await page.goto(action.url, { waitUntil: 'domcontentloaded', timeout });
        return;
      }
      if (action.type === 'click') {
        await page.locator(action.selector).click({ timeout });
        return;
      }
      if (action.type === 'type') {
        await page.locator(action.selector).fill(action.text, { timeout });
        return;
      }
      if (action.type === 'select') {
        await page.locator(action.selector).selectOption(action.value, { timeout });
        return;
      }
    },
    async close(): Promise<void> {
      await context.close();
      await proxy.close();
    },
  };
  return session;
}
