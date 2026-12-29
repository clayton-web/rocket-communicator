/// <reference lib="dom" />
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { BrowserContext, Page } from 'playwright-core';

import {
  PINNED_BROWSER_ARGS,
  isMessagesProfile,
  sameBrowserProfile,
} from './conversation-browser.js';
import {
  messagesNetworkHosts,
  messagesNetworkUrl,
  startMessagesProxy,
  messagesBlockedHostLogger,
} from './conversation-egress.js';

const ROOT = 'https://messages.google.com';
const THREAD = /^\/web\/u\/(\d{1,3})\/conversations\/([A-Za-z0-9_-]{1,128})$/;
const LIST = 'mws-conversations-list[data-e2e-conversations-list]';
const ITEM = 'a[data-e2e-conversation][role=option]';
const HEADER = '[data-e2e-header-title] .title-name';
const ROW = '[data-e2e-message-wrapper-core][data-e2e-message-id]';
const LOAD_MESSAGES = '[data-e2e-messages-list] button.load-more';
const MAX_MATCHES = 8;
const MAX_LIST_ROWS = 400;
const MAX_LIST_LOADS = 3;
const MAX_HISTORY_LOADS = 2;
const LIST_ROWS = LIST + ' ' + ITEM;
const LOAD_CONVERSATIONS = LIST + ' button.load-more';
const LOAD_WAIT_MS = 4_000;

export interface MessagesBrowserConfig {
  readonly executablePath: string;
  readonly userDataDir: string;
  readonly headless: boolean;
  readonly hosts: ReadonlySet<string>;
}

export interface MessagesThread {
  readonly path: string;
  readonly name: string;
  readonly group: boolean;
  readonly unread: boolean;
  readonly snippet?: string | null;
  readonly when?: string | null;
  readonly match?: 'exact' | 'recipient' | 'topic' | 'overview';
}

export interface MessagesRow {
  /** Raw row offset from newest, including non-text and filtered rows. */
  readonly sourceOffset?: number;
  readonly outgoing: boolean;
  readonly text: string;
  readonly when: string | null;
  readonly participant: string | null;
}

export interface MessagesHistory {
  readonly thread: MessagesThread;
  readonly rows: readonly MessagesRow[];
  readonly mayHaveOlder: boolean;
  readonly nextOffset: number | null;
}

export interface MessagesBrowser {
  search(
    query: string,
    isSensitive: (name: string, snippet: string) => boolean,
    mode?: 'recipient' | 'topic' | 'any',
  ): Promise<{ threads: MessagesThread[]; more: boolean }>;
  read(thread: MessagesThread, offset?: number): Promise<MessagesHistory>;
  close(): Promise<void>;
}

export function readMessagesBrowserConfig(
  env: Readonly<Record<string, string | undefined>>,
): MessagesBrowserConfig | null {
  if (env.CORE_MESSAGES_WEB_ENABLED !== 'true' || env.CORE_ISOLATED_DEV_HOST !== 'true')
    return null;
  const executablePath = env.CORE_BROWSER_EXECUTABLE?.trim();
  const userDataDir = env.CORE_MESSAGES_BROWSER_USER_DATA_DIR?.trim();
  const generalProfile = env.CORE_BROWSER_USER_DATA_DIR?.trim();
  const hosts = messagesNetworkHosts(env.CORE_MESSAGES_NETWORK_HOSTS);
  if (
    !executablePath ||
    !userDataDir ||
    !hosts ||
    (generalProfile && sameBrowserProfile(userDataDir, generalProfile))
  )
    return null;
  return {
    executablePath,
    userDataDir,
    hosts,
    headless: env.CORE_MESSAGES_BROWSER_HEADLESS !== 'false',
  };
}

function threadPath(value: string): string | null {
  try {
    const url = new URL(value, ROOT);
    return url.origin === ROOT && !url.search && !url.hash && THREAD.test(url.pathname)
      ? url.pathname
      : null;
  } catch {
    return null;
  }
}

function normalized(value: string): string {
  return value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

function phoneDigits(value: string): string | null {
  if (!/^[+\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

function exactRecipient(name: string, query: string): boolean {
  const number = phoneDigits(query);
  return /^[+\d\s().-]+$/.test(query)
    ? number !== null && phoneDigits(name) === number
    : normalized(name) === normalized(query);
}

export function matchesMessagesRecipient(name: string, query: string): boolean {
  const needle = normalized(query);
  if (needle.length < 2 || needle.length > 100) return false;
  if (/^[+\d\s().-]+$/.test(needle))
    return exactRecipient(name, query) && phoneDigits(query) !== null;
  if (exactRecipient(name, query)) return true;
  // Match whole name tokens or token prefixes, not substrings within unrelated names.
  const words = normalized(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const queryWords = needle.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (
    queryWords.length > 0 && queryWords.every((word) => words.some((part) => part.startsWith(word)))
  );
}

function requireMessagesPage(page: Page): void {
  const url = new URL(page.url());
  if (url.origin !== ROOT || !/^\/web(?:\/|$)/.test(url.pathname)) {
    throw new Error('messages-authentication-required');
  }
}

async function ready(page: Page): Promise<void> {
  requireMessagesPage(page);
  if (await page.getByRole('dialog').count())
    throw new Error('messages-owner-intervention-required');
  try {
    await page.locator(LIST).first().waitFor({ state: 'visible', timeout: 8_000 });
  } catch (error) {
    requireMessagesPage(page);
    if (await page.getByRole('dialog').count())
      throw new Error('messages-owner-intervention-required');
    if (
      (await page.getByRole('button', { name: 'Sign in', exact: false }).count()) ||
      (await page.getByRole('link', { name: 'Sign in', exact: false }).count())
    ) {
      throw new Error('messages-authentication-required');
    }
    throw error;
  }
  if (await page.getByRole('dialog').count())
    throw new Error('messages-owner-intervention-required');
}

/** Only these two fixed, read-only pagination controls can receive a DOM click. */
async function loadMore(
  page: Page,
  kind: 'conversations' | 'history',
): Promise<'loaded' | 'missing' | 'incomplete'> {
  const selector = kind === 'conversations' ? LOAD_CONVERSATIONS : LOAD_MESSAGES;
  const rowSelector = kind === 'conversations' ? LIST_ROWS : ROW;
  try {
    const button = page.locator(selector);
    const count = await button.count();
    if (count === 0) return 'missing';
    if (count !== 1) return 'incomplete';
    const before = await page.locator(rowSelector).count();
    // Google uses off-screen accessibility buttons. A pointer click cannot reach them.
    const dispatched = await button.evaluate(
      (element) => {
        if (
          !(element instanceof HTMLButtonElement) ||
          element.disabled ||
          element.getAttribute('aria-disabled') === 'true'
        )
          return false;
        element.click();
        return true;
      },
      undefined,
      { timeout: 1_000 },
    );
    if (!dispatched) return 'incomplete';
    const grew = await page.waitForFunction(
      ({ rowSelector, before }) => document.querySelectorAll(rowSelector).length > before,
      { rowSelector, before },
      { polling: 100, timeout: LOAD_WAIT_MS },
    );
    await grew.dispose();
    return 'loaded';
  } catch {
    // A failed/page-recycled load is not proof that the earlier results were absent
    // or that the conversation is complete.
    return 'incomplete';
  }
}

/** Only fixed Messages UI reads; no arbitrary URL, selector, screenshot, typing or send. */
export function attachMessagesBrowser(page: Page, close: () => Promise<void>): MessagesBrowser {
  return {
    async search(query, isSensitive, mode = 'any') {
      if (
        typeof query !== 'string' ||
        query.length > 100 ||
        (query && normalized(query).length < 2)
      ) {
        throw new Error('messages-invalid-search');
      }
      const needle = normalized(query);
      await ready(page);
      await page.locator(LIST_ROWS).first().waitFor({ state: 'attached', timeout: 8_000 });
      const matches = new Map<string, MessagesThread>();
      let more = false;
      for (let attempt = 0; attempt <= MAX_LIST_LOADS; attempt += 1) {
        await ready(page);
        const currentSlot = /^\/web\/u\/(\d{1,3})\/conversations(?:\/|$)/.exec(
          new URL(page.url()).pathname,
        )?.[1];
        if (!currentSlot) throw new Error('messages-account-unverified');
        const list = page.locator(LIST_ROWS);
        const items = await list.evaluateAll(
          (elements, max) =>
            elements.slice(0, max).map((element) => {
              const relative = element.querySelector('mws-relative-timestamp.snippet-timestamp');
              const weekday = relative?.querySelector('.weekday-aria-label');
              const stamp = element.querySelector(
                '[data-e2e-conversation-timestamp], [data-e2e-conversation-time], time',
              );
              const when =
                weekday?.textContent?.trim() ||
                weekday?.getAttribute('aria-label')?.trim() ||
                relative?.textContent?.trim() ||
                stamp?.getAttribute('datetime') ||
                stamp?.textContent?.trim() ||
                null;
              return {
                path: element.getAttribute('href') ?? '',
                name:
                  element.querySelector('[data-e2e-conversation-name]')?.textContent?.trim() ?? '',
                group: Boolean(element.querySelector('mws-group-avatar')),
                unread: element.getAttribute('data-e2e-is-unread') === 'true',
                snippet:
                  element.querySelector('[data-e2e-conversation-snippet]')?.textContent?.trim() ??
                  '',
                when,
              };
            }),
          MAX_LIST_ROWS,
        );
        for (const item of items) {
          const path = threadPath(item.path);
          if (
            !path ||
            THREAD.exec(path)?.[1] !== currentSlot ||
            !item.name ||
            item.name.length > 200 ||
            isSensitive(item.name, '')
          )
            continue;
          // Screen the entire snippet before truncation or topic matching.
          const snippet =
            item.snippet && item.snippet.length <= 12_000 && !isSensitive(item.name, item.snippet)
              ? item.snippet.slice(0, 280)
              : null;
          const match = !needle
            ? 'overview'
            : mode !== 'topic' && exactRecipient(item.name, query)
              ? 'exact'
              : mode !== 'topic' && matchesMessagesRecipient(item.name, query)
                ? 'recipient'
                : mode !== 'recipient' && snippet && normalized(snippet).includes(needle)
                  ? 'topic'
                  : null;
          if (!match) continue;
          matches.set(path, {
            path,
            name: item.name,
            group: item.group,
            unread: item.unread,
            snippet,
            when: item.when && !isSensitive('', item.when) ? item.when.slice(0, 100) : null,
            match,
          });
        }
        const mayLoad = (await page.locator(LOAD_CONVERSATIONS).count()) > 0;
        more = matches.size > MAX_MATCHES || (await list.count()) > MAX_LIST_ROWS || mayLoad;
        // An overview only reads the most recent visible rows. Named search may load
        // additional rows to find all visible exact-name duplicates.
        if (
          !needle ||
          attempt === MAX_LIST_LOADS ||
          matches.size >= MAX_MATCHES ||
          (await list.count()) >= MAX_LIST_ROWS ||
          !mayLoad
        )
          break;
        const loaded = await loadMore(page, 'conversations');
        requireMessagesPage(page);
        const slotAfterLoad = /^\/web\/u\/(\d{1,3})\/conversations(?:\/|$)/.exec(
          new URL(page.url()).pathname,
        )?.[1];
        if (slotAfterLoad !== currentSlot) throw new Error('messages-account-unverified');
        if (loaded !== 'loaded') {
          // The button may disappear before new rows arrive. Keep the partial flag.
          more = true;
          break;
        }
      }
      const rows = [...matches.values()];
      if (needle && mode !== 'topic') {
        const rank = (thread: MessagesThread) =>
          thread.match === 'exact' ? 0 : thread.match === 'recipient' ? 1 : 2;
        rows.sort((a, b) => rank(a) - rank(b));
      }
      return { threads: rows.slice(0, MAX_MATCHES), more };
    },
    async read(thread, offset = 0) {
      const path = threadPath(thread.path);
      const currentSlot = /^\/web\/u\/(\d{1,3})\/conversations(?:\/|$)/.exec(
        new URL(page.url()).pathname,
      )?.[1];
      if (
        !path ||
        !currentSlot ||
        THREAD.exec(path)?.[1] !== currentSlot ||
        !Number.isInteger(offset) ||
        offset < 0 ||
        offset > 120
      ) {
        throw new Error('messages-thread-refused');
      }
      await ready(page);
      // Only the path observed in the conversation list may be opened by the caller.
      if (threadPath(page.url()) !== path) {
        await page.goto(ROOT + path, { waitUntil: 'domcontentloaded', timeout: 12_000 });
      }
      await ready(page);
      await page.locator(HEADER).waitFor({ state: 'visible', timeout: 8_000 });
      await page.locator('[data-e2e-messages-list]').waitFor({ state: 'visible', timeout: 8_000 });
      await page.locator(ROW).first().waitFor({ state: 'attached', timeout: 8_000 });
      const verify = async () => {
        requireMessagesPage(page);
        if (
          threadPath(page.url()) !== path ||
          normalized(await page.locator(HEADER).innerText()) !== normalized(thread.name)
        ) {
          throw new Error('messages-thread-changed');
        }
      };
      await verify();
      let loadIncomplete = false;
      for (let attempt = 0; offset > 0 && attempt < MAX_HISTORY_LOADS; attempt += 1) {
        if ((await page.locator(ROW).count()) >= offset + 30) break;
        const loaded = await loadMore(page, 'history');
        await verify();
        if (loaded !== 'loaded') {
          loadIncomplete = loaded === 'incomplete';
          break;
        }
      }
      const count = await page.locator(ROW).count();
      const end = Math.max(0, count - offset);
      const start = Math.max(0, end - 30);
      const rows = await page.locator(ROW).evaluateAll(
        (elements, range) =>
          elements.slice(range.start, range.end).flatMap((element, index) => {
            const body = element.querySelector(
              '[data-e2e-text-message-content] [data-e2e-message-content]',
            );
            if (!body) return [];
            const text = (body.textContent ?? '').trim();
            if (!text || text.length > 12_000) return [];
            const label =
              element
                .querySelector('[data-e2e-message-focus-element]')
                ?.getAttribute('aria-label') ?? '';
            const direction = element.getAttribute('data-e2e-message-outgoing');
            if (direction !== 'true' && direction !== 'false') return [];
            // The accessibility label repeats the private body after "<sender> said: ".
            // Match that exact body before parsing metadata; never match timestamp-like
            // words inside the sender name or message, or return the label wholesale.
            const said = label.indexOf(' said: ');
            const bodyStart = said + ' said: '.length;
            const suffix =
              said > 0 &&
              said <= 200 &&
              (direction !== 'true' || label.startsWith('You said: ')) &&
              label.startsWith(text, bodyStart)
                ? label.slice(bodyStart + text.length)
                : '';
            const metadata = /^(?:\.\s+|\s+)(?:Edited\.\s+)?(.*)$/s.exec(suffix)?.[1] ?? '';
            const when = (
              direction === 'true'
                ? /^Sent on (.{1,100}?) at (.{1,30}?)(?:\.(?=\s|$)|$)/
                : /^Received on (.{1,100}?) at (.{1,30}?)(?:\.(?=\s|$)|$)/
            ).exec(metadata);
            return [
              {
                sourceOffset: range.count - 1 - (range.start + index),
                outgoing: direction === 'true',
                text,
                when: when ? (when[1] + ' ' + when[2]).slice(0, 100) : null,
                participant:
                  element
                    .querySelector('.participant-display-name-text')
                    ?.textContent?.trim()
                    .slice(0, 200) ?? null,
              },
            ];
          }),
        { start, end, count },
      );
      await verify();
      const mayHaveOlder =
        loadIncomplete || start > 0 || (await page.locator(LOAD_MESSAGES).count()) > 0;
      return {
        thread,
        rows,
        mayHaveOlder,
        nextOffset:
          end > start && mayHaveOlder && offset + end - start <= 120 ? offset + end - start : null,
      };
    },
    close,
  };
}

export async function openMessagesBrowser(config: MessagesBrowserConfig): Promise<MessagesBrowser> {
  if (!existsSync(config.executablePath)) throw new Error('messages-browser-unavailable');
  if (!isMessagesProfile(config.userDataDir)) throw new Error('messages-profile-not-dedicated');
  const proxy = await startMessagesProxy(config.hosts);
  let context: BrowserContext | undefined;
  let page: Page | undefined;
  let authenticationBlocked = false;
  async function close() {
    try {
      // Keep the transport available while Chromium closes its session.
      // Avoid persisting a Messages tab that could be restored before routes are installed.
      if (page && !page.isClosed()) {
        await page
          .goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 2_000 })
          .catch(() => undefined);
      }
      await context?.close();
    } finally {
      await proxy.close();
    }
  }
  try {
    const { chromium } = createRequire(import.meta.url)(
      'playwright-core',
    ) as typeof import('playwright-core');
    context = await chromium.launchPersistentContext(config.userDataDir, {
      executablePath: config.executablePath,
      headless: config.headless,
      proxy: {
        server: proxy.server,
        username: proxy.username,
        password: proxy.password,
        bypass: '<-loopback>',
      },
      serviceWorkers: 'block',
      acceptDownloads: false,
      args: PINNED_BROWSER_ARGS,
      timeout: 20_000,
    });
    const active = context;
    const logBlocked = messagesBlockedHostLogger();
    await active.route('**/*', async (route) => {
      if (messagesNetworkUrl(route.request().url(), config.hosts)) await route.continue();
      else {
        const request = route.request();
        const url = request.url();
        try {
          // Background account checks, iframes and restored tabs are not sign-in redirects.
          if (
            page &&
            request.isNavigationRequest() &&
            request.resourceType() === 'document' &&
            request.frame() === page.mainFrame() &&
            new URL(url).hostname === 'accounts.google.com'
          ) {
            authenticationBlocked = true;
          }
        } catch {
          /* A request without an associated frame remains blocked. */
        }
        logBlocked(url);
        await route.abort();
      }
    });
    await active.routeWebSocket('**/*', (socket) => {
      if (messagesNetworkUrl(socket.url(), config.hosts)) socket.connectToServer();
      else {
        logBlocked(socket.url());
        socket.close();
      }
    });
    // Session restoration can race route installation. Never reuse a restored tab.
    page = await active.newPage();
    active.on('page', (other) => {
      if (other !== page) void other.close().catch(() => {});
    });
    for (const other of active.pages()) {
      if (other !== page) await other.close();
    }
    await page.goto(ROOT + '/web', { waitUntil: 'domcontentloaded', timeout: 12_000 });
    await ready(page);
    return attachMessagesBrowser(page, close);
  } catch (error) {
    await close().catch(() => undefined);
    // Explicit adapter diagnoses (including owner-intervention) take precedence.
    if (error instanceof Error && error.message.startsWith('messages-')) throw error;
    if (authenticationBlocked) throw new Error('messages-authentication-required');
    throw error;
  }
}
