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
}

/**
 * Product Chromium session confined to one exact origin (scheme, host, and port).
 * Navigation, redirects, subresources, frames, and other network requests are
 * aborted off-origin. WebSockets off-origin are closed. Popups are closed.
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

  const context: PlaywrightContext = await input.browser.newContext({
    acceptDownloads: false,
    serviceWorkers: 'block',
  });
  await context.route('**/*', async (route) => {
    const target = route.request().url();
    if (!allowed(target)) {
      note(route.request().resourceType() || 'request', target);
      await route.abort();
      return;
    }
    await route.continue();
  });
  await context.routeWebSocket(/.*/, (socket) => {
    const target = socket.url();
    if (!allowed(target)) {
      note('websocket', target);
      void socket.close({ code: 1008, reason: 'origin' });
      return;
    }
    socket.connectToServer();
  });
  const page: PlaywrightPage = await context.newPage();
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

  const session: ConfinedSession = {
    origin,
    blocked: () => blocked.slice(),
    confinementViolation: () => blocked[0] ?? null,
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
        }> = [];
        const nodes = document.querySelectorAll('a, button, input, select, textarea');
        nodes.forEach((node, index) => {
          const element = node as HTMLElement;
          const tag = element.tagName;
          const input = element as HTMLInputElement;
          const form =
            'form' in element && element.form instanceof HTMLFormElement
              ? element.form
              : element.closest('form');
          let role = 'text';
          if (tag === 'A') role = 'link';
          else if (
            tag === 'BUTTON' ||
            (tag === 'INPUT' && (input.type === 'submit' || input.type === 'button'))
          ) {
            role = 'button';
          } else if (tag === 'SELECT') role = 'select';
          else if (tag === 'TEXTAREA' || tag === 'INPUT') role = 'textbox';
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
    },
  };
  return session;
}
