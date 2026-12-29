import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { assessStep6Browse } from '../src/step6-browse.js';
import { messagesNetworkHosts, messagesNetworkUrl } from '../src/conversation-egress.js';
import {
  openConversationBrowser,
  readConversationBrowserConfig,
} from '../src/conversation-browser.js';
import {
  attachMessagesBrowser,
  matchesMessagesRecipient,
  readMessagesBrowserConfig,
} from '../src/messages-browser.js';

describe('MI-003 isolation', () => {
  const env = {
    CORE_MESSAGES_WEB_ENABLED: 'true',
    CORE_ISOLATED_DEV_HOST: 'true',
    CORE_BROWSER_EXECUTABLE: '/fixture/brave',
    CORE_BROWSER_USER_DATA_DIR: '/fixture/general',
    CORE_MESSAGES_BROWSER_USER_DATA_DIR: '/fixture/messages',
    CORE_MESSAGES_NETWORK_HOSTS: 'instantmessaging-pa.googleapis.com,www.gstatic.com',
  };

  it('requires dev opt-in and a distinct paired profile', () => {
    expect(readMessagesBrowserConfig(env)?.userDataDir).toBe('/fixture/messages');
    expect(readMessagesBrowserConfig({ ...env, CORE_ISOLATED_DEV_HOST: 'false' })).toBeNull();
    expect(readMessagesBrowserConfig({ ...env, CORE_MESSAGES_WEB_ENABLED: 'false' })).toBeNull();
    const shared = { ...env, CORE_BROWSER_USER_DATA_DIR: '/fixture/messages' };
    expect(readMessagesBrowserConfig(shared)).toBeNull();
    expect(readConversationBrowserConfig(shared)).toBeNull();
    expect(assessStep6Browse('https://messages.google.com/web').ok).toBe(false);
    expect(assessStep6Browse('https://messages.google.com./web').ok).toBe(false);
    expect(assessStep6Browse('https://example.com/').ok).toBe(true);
  });

  it('refuses a Messages-designated profile even when flags and Messages profile variable are absent', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'rocket-mi-profile-'));
    try {
      writeFileSync(join(profile, '.rocket-messages-profile'), '');
      const generic = {
        CORE_BROWSER_EXECUTABLE: '/fixture/brave',
        CORE_BROWSER_USER_DATA_DIR: profile,
      };
      expect(readConversationBrowserConfig(generic)).toBeNull();
      await expect(
        openConversationBrowser({
          executablePath: '/fixture/brave',
          userDataDir: profile,
          headless: true,
        }),
      ).rejects.toThrow('browser_messages_profile_refused');
      expect(
        readConversationBrowserConfig({
          ...generic,
          CORE_BROWSER_USER_DATA_DIR: 'C:\\rocket-dev\\brave-profile-mi003',
        }),
      ).toBeNull();
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
  });

  it('permits only exact configured hosts for app transport', () => {
    const hosts = messagesNetworkHosts(env.CORE_MESSAGES_NETWORK_HOSTS)!;
    expect(messagesNetworkUrl('https://messages.google.com/web', hosts)).toBe(true);
    expect(messagesNetworkUrl('wss://instantmessaging-pa.googleapis.com/ws', hosts)).toBe(true);
    for (const url of [
      'https://evil.example/',
      'https://mail.google.com/',
      'https://127.0.0.1/',
      'https://unconfigured.googleapis.com/',
      'wss://messages.google.com:8443/ws',
      'http://messages.google.com/web',
      'https://user:pass@messages.google.com/',
    ])
      expect(messagesNetworkUrl(url, hosts), url).toBe(false);
    expect(messagesNetworkHosts('*.googleapis.com')).toBeNull();
    expect(messagesNetworkHosts('accounts.google.com')).toBeNull();
    expect(messagesNetworkHosts('evil.example')).toBeNull();
    expect(messagesNetworkHosts('gmail.googleapis.com')).toBeNull();
    expect(messagesNetworkHosts('arbitrary.clients6.google.com')).toBeNull();
    const defaults = messagesNetworkHosts(undefined)!;
    for (const host of [
      'instantmessaging-pa.clients6.google.com',
      'instantmessaging-pa-jms-us.clients6.google.com',
      'people-pa.clients6.google.com',
      'www.gstatic.com',
      'ssl.gstatic.com',
    ]) {
      expect(messagesNetworkUrl('https://' + host, defaults)).toBe(true);
    }
  });

  it('matches recipient names or full phone numbers, never short numeric fragments', () => {
    expect(matchesMessagesRecipient('Alex Example', 'alex')).toBe(true);
    expect(matchesMessagesRecipient('+1 (604) 555-0101', '6045550101')).toBe(true);
    expect(matchesMessagesRecipient('+1 (604) 555-0101', '0101')).toBe(false);
    expect(matchesMessagesRecipient('Alex Example', 'unrelated')).toBe(false);
    expect(matchesMessagesRecipient('Joanne Smith', 'ann')).toBe(false);
  });
});

describe('MI-003 sanitized DOM fixture', () => {
  it('uses the dynamic account slot, retains direction, and never touches compose', async () => {
    const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const list = `<mws-conversations-list data-e2e-conversations-list>
      <a role="option" data-e2e-conversation data-e2e-is-unread="true" href="/web/u/7/conversations/abc"><span data-e2e-conversation-name>Alex Example</span><span data-e2e-conversation-snippet>Lease renewal</span><mws-relative-timestamp class="snippet-timestamp"><span>Sun</span><span class="weekday-aria-label">Sunday</span></mws-relative-timestamp></a>
      <a role="option" data-e2e-conversation href="/web/u/7/conversations/def"><span data-e2e-conversation-name>Alex Other</span><span data-e2e-conversation-snippet>Your verification code is 123456</span><mws-group-avatar></mws-group-avatar><mws-relative-timestamp class="snippet-timestamp">9:12 AM</mws-relative-timestamp></a>
      <a role="option" data-e2e-conversation href="/web/u/7/conversations/xyz"><span data-e2e-conversation-name>Casey</span></a>
      </mws-conversations-list>`;
    const row = (
      id: string,
      outgoing: boolean,
      text: string,
      label = `${outgoing ? 'You' : 'Alex Example'} said: ${text}. ${outgoing ? 'Edited. Sent' : 'Received'} on December 26 at 9:00 AM. Delivered.`,
    ) => `<div data-e2e-message-wrapper-core data-e2e-message-outgoing="${outgoing}" data-e2e-message-id="${id}">
      <div data-e2e-message-focus-element aria-label="${label}">
      <div data-e2e-text-message-content><div data-e2e-message-content>${text}</div></div></div></div>`;
    const compose =
      '<div data-e2e-message-input-box contenteditable="true"></div><button data-e2e-send-text-button disabled>Send</button>';
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://messages.google.com') return route.abort();
      const html = url.pathname.endsWith('/abc')
        ? list +
          '<div data-e2e-header-title><span class="title-name">Alex Example</span></div><div data-e2e-messages-list>' +
          row('r1', false, 'Sent on Monday at noon. Viewing booked') +
          row('r2', true, 'Thanks') +
          row(
            'r3',
            false,
            'Wrong direction',
            'Alex Example said: Wrong direction. Sent on December 26 at 9:00 AM.',
          ) +
          row(
            'r4',
            false,
            'Body mismatch',
            'Alex Example said: Other body. Received on December 26 at 9:00 AM.',
          ) +
          row(
            'r5',
            false,
            'No separator',
            'Alex Example said: No separatorReceived on December 26 at 9:00 AM.',
          ) +
          '</div>' +
          compose
        : list;
      await route.fulfill({ contentType: 'text/html', body: html });
    });
    try {
      await page.goto('https://messages.google.com/web/u/7/conversations');
      const adapter = attachMessagesBrowser(page, () => context.close());
      const sensitive = (_name: string, snippet: string) => snippet.includes('verification code');
      const overview = await adapter.search('', sensitive);
      expect(overview.threads[0]).toMatchObject({ snippet: 'Lease renewal', when: 'Sunday' });
      expect(overview.threads[1]?.snippet).toBeNull();
      expect(overview.threads[1]?.when).toBe('9:12 AM');
      expect(
        (await adapter.search('lease', sensitive, 'topic')).threads.map((thread) => thread.name),
      ).toEqual(['Alex Example']);
      expect((await adapter.search('123456', sensitive, 'topic')).threads).toEqual([]);
      const result = await adapter.search('Alex', sensitive);
      expect(result.threads.map((thread) => [thread.name, thread.group])).toEqual([
        ['Alex Example', false],
        ['Alex Other', true],
      ]);
      const history = await adapter.read(result.threads[0]!);
      expect(history.rows.map((message) => [message.outgoing, message.text])).toEqual([
        [false, 'Sent on Monday at noon. Viewing booked'],
        [true, 'Thanks'],
        [false, 'Wrong direction'],
        [false, 'Body mismatch'],
        [false, 'No separator'],
      ]);
      expect(history.rows[0]?.when).toBe('December 26 9:00 AM');
      expect(history.rows.map((message) => message.when)).toEqual([
        'December 26 9:00 AM',
        'December 26 9:00 AM',
        null,
        null,
        null,
      ]);
      expect(history.rows[0]?.sourceOffset).toBe(4);
      expect(await page.locator('[data-e2e-message-input-box]').textContent()).toBe('');
      expect(await page.locator('[data-e2e-send-text-button]').isDisabled()).toBe(true);
      await expect(
        adapter.read({ ...result.threads[0]!, path: '/web/u/0/conversations/abc' }),
      ).rejects.toThrow('thread-refused');
      await expect(adapter.read({ ...result.threads[0]!, name: 'Wrong name' })).rejects.toThrow(
        'thread-changed',
      );
      await page.setContent('<div role="dialog">Use here</div>');
      await expect(adapter.search('', sensitive)).rejects.toThrow('owner-intervention-required');
    } finally {
      await browser.close();
    }
  });
  it.each([false, true])(
    'loads off-screen inbox/history controls or returns partial results (stalled=%s)',
    async (stalled) => {
      const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
      try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        const page = await context.newPage();
        const item = (id: string, name: string) =>
          `<a role="option" data-e2e-conversation href="/web/u/7/conversations/${id}"><span data-e2e-conversation-name>${name}</span><span data-e2e-conversation-snippet>Lease renewal</span></a>`;
        const row = (i: number) =>
          `<div data-e2e-message-wrapper-core data-e2e-message-outgoing="false" data-e2e-message-id="r${i}"><div data-e2e-message-focus-element aria-label="Alex Example said: Message ${i}. Received on December 26 at 9:00 AM."><div data-e2e-text-message-content><div data-e2e-message-content>Message ${i}</div></div></div></div>`;
        // The live client's accessibility control cannot be reached by pointer.
        // Remove it immediately, then append delayed rows (or simulate a stalled fetch).
        const button = (
          additionalRows: string,
        ) => `<button class="load-more" style="position:fixed;left:-9999px">Load more</button>
        <script>
          (() => {
            const button = document.currentScript.previousElementSibling;
            button.addEventListener('click', () => {
              const list = button.parentElement;
              button.remove();
              setTimeout(() => list.insertAdjacentHTML('afterbegin', ${JSON.stringify(stalled ? '' : additionalRows)}), 650);
            });
          })();
        </script>`;
        const list = `<mws-conversations-list data-e2e-conversations-list>${item('abc', 'Alex Example')}`;
        const inbox = list + button(item('def', 'Alex Other')) + '</mws-conversations-list>';
        const threadPage =
          list +
          '</mws-conversations-list>' +
          '<div data-e2e-header-title><span class="title-name">Alex Example</span></div><div data-e2e-messages-list>' +
          button(Array.from({ length: 30 }, (_, i) => row(i)).join('')) +
          Array.from({ length: 35 }, (_, i) => row(i + 30)).join('') +
          '</div>';
        await context.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== 'https://messages.google.com') return route.abort();
          await route.fulfill({
            contentType: 'text/html',
            body: url.pathname.endsWith('/abc') ? threadPage : inbox,
          });
        });
        await page.goto('https://messages.google.com/web/u/7/conversations');
        const adapter = attachMessagesBrowser(page, () => context.close());
        const result = await adapter.search('lease', () => false, 'topic');
        expect(result.threads.map((thread) => thread.name)).toEqual(
          stalled ? ['Alex Example'] : ['Alex Example', 'Alex Other'],
        );
        expect(result.more).toBe(stalled);
        const thread = result.threads.find((candidate) => candidate.name === 'Alex Example')!;
        const recent = await adapter.read(thread);
        expect(recent.rows).toHaveLength(30);
        expect(recent.nextOffset).toBe(30);
        const older = await adapter.read(thread, 30);
        expect(older.rows).toHaveLength(stalled ? 5 : 30);
        expect(older.rows.at(-1)).toMatchObject({
          text: 'Message 34',
          sourceOffset: 30,
          when: 'December 26 9:00 AM',
        });
        expect(older.rows[0]?.text).toBe(stalled ? 'Message 30' : 'Message 5');
        expect(older.mayHaveOlder).toBe(true);
        expect(older.nextOffset).toBe(stalled ? 35 : 60);
        if (!stalled) {
          const oldest = await adapter.read(thread, 60);
          expect(oldest.rows.map((message) => message.text)).toEqual(
            Array.from({ length: 5 }, (_, i) => 'Message ' + i),
          );
          expect(oldest.mayHaveOlder).toBe(false);
          expect(oldest.nextOffset).toBeNull();
        }
      } finally {
        await browser.close();
      }
    },
    20_000,
  );
});
