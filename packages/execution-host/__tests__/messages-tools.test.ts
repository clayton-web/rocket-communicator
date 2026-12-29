import { describe, expect, it } from 'vitest';
import type { MessagesBrowser, MessagesThread } from '@aicaa/s2-action';

import { messagesTurnTools } from '../src/messages-tools.js';

const thread: MessagesThread = {
  path: '/web/u/7/conversations/abc',
  name: 'Alex Example',
  group: false,
  unread: true,
};
const signal = () => new AbortController().signal;

describe('MI-003 turn tools', () => {
  it('requires a discovered thread, filters private alerts and clears turn state', async () => {
    let opens = 0;
    let reads = 0;
    let closes = 0;
    const browser: MessagesBrowser = {
      search: async () => ({ threads: [thread], more: false }),
      read: async (target) => {
        reads += 1;
        expect(target).toEqual(thread);
        return {
          thread,
          nextOffset: null,
          mayHaveOlder: false,
          rows: [
            { outgoing: false, text: 'Viewing booked', when: 'December 26', participant: null },
            {
              outgoing: false,
              text: 'Your verification code is 123456',
              when: null,
              participant: null,
            },
            {
              outgoing: false,
              text: 'Fraud alert: transaction for $500',
              when: null,
              participant: null,
            },
          ],
        };
      },
      close: async () => {
        closes += 1;
      },
    };
    const tools = messagesTurnTools(async () => {
      opens += 1;
      return browser;
    });
    expect(await tools.call('messages_read_thread', { thread_ref: 'm1' }, signal())).toContain(
      'refused',
    );
    expect(opens).toBe(0);
    const matches = await tools.call('messages_search', { query: 'Alex' }, signal());
    expect(matches).toContain('m1');
    expect(matches).not.toContain('/web/u/');
    const result = await tools.call('messages_read_thread', { thread_ref: 'm1' }, signal());
    expect(result).toContain('Viewing booked');
    expect(result).not.toContain('123456');
    expect(result).not.toContain('Fraud alert');
    expect(
      await tools.call('messages_send', { thread_ref: 'm1', body: 'Do not send' }, signal()),
    ).toContain('Sending is not available');
    expect(reads).toBe(1);
    await tools.close();
    expect(closes).toBe(1);
    const next = messagesTurnTools(async () => browser);
    expect(await next.call('messages_read_thread', { thread_ref: 'm1' }, signal())).toContain(
      'refused',
    );
  });

  it('lists ambiguous candidates with distinct turn-local references and asks for disambiguation', async () => {
    const tools = messagesTurnTools(async () => ({
      search: async () => ({
        threads: [thread, { ...thread, path: '/web/u/7/conversations/def', name: 'Alex Other' }],
        more: false,
      }),
      read: async () => {
        throw new Error('must not open');
      },
      close: async () => {},
    }));
    const result = await tools.call('messages_search', { query: 'Alex' }, signal());
    expect(result).toContain('Ambiguous recipient');
    expect(result).toContain('"thread_ref":"m1"');
    expect(result).toContain('"thread_ref":"m2"');
    await tools.close();
  });

  it('prefers exact recipient matches and returns bounded inbox snippets without sensitive previews', async () => {
    const other = {
      ...thread,
      path: '/web/u/7/conversations/def',
      name: 'Alex Other',
      match: 'recipient' as const,
    };
    const exact = { ...thread, match: 'exact' as const, snippet: 'Urgent viewing', when: 'Today' };
    const tools = messagesTurnTools(async () => ({
      search: async (query) => ({
        threads: query
          ? [other, exact]
          : [exact, { ...other, snippet: 'Your verification code is 123456' }],
        more: false,
      }),
      read: async () => {
        throw new Error('not needed');
      },
      close: async () => {},
    }));
    const named = await tools.call(
      'messages_search',
      { query: 'Alex Example', mode: 'recipient' },
      signal(),
    );
    expect(named).toContain('Alex Example');
    expect(named).not.toContain('Alex Other');
    const overview = await tools.call('messages_search', {}, signal());
    expect(overview).toContain('Urgent viewing');
    expect(overview).toContain('Today');
    expect(overview).not.toContain('123456');
  });

  it('resumes pagination at the first eligible raw row trimmed for the character budget', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      outgoing: false,
      text:
        index === 12 ? 'Your verification code is 123456' : 'row-' + index + ' ' + 'x'.repeat(590),
      when: null,
      participant: null,
      sourceOffset: 29 - index,
    }));
    const tools = messagesTurnTools(async () => ({
      search: async () => ({ threads: [thread], more: false }),
      read: async () => ({ thread, nextOffset: 30, mayHaveOlder: true, rows }),
      close: async () => {},
    }));
    await tools.call('messages_search', { query: 'Alex' }, signal());
    const result = await tools.call('messages_read_thread', { thread_ref: 'm1' }, signal());
    const data = JSON.parse(result.slice(result.indexOf('\n') + 1));
    expect(data.messages.length).toBeGreaterThan(0);
    expect(data.messages.length).toBeLessThan(29);
    const oldest = Number(/^row-(\d+)/.exec(data.messages[0].text)?.[1]);
    const nearestTrimmed = rows
      .filter((row) => row.sourceOffset > 29 - oldest && !row.text.includes('123456'))
      .at(-1)!;
    expect(data.next_offset).toBe(nearestTrimmed.sourceOffset);
    expect(result).not.toContain('123456');
    expect(result.length).toBeLessThanOrEqual(4000);
  });

  it.each([
    ['messages-authentication-required', 'sign-in'],
    ['messages-owner-intervention-required', 'Owner intervention'],
    ['messages-account-unverified', 'slot'],
    ['messages-thread-changed', 'identity'],
    ['ProcessSingleton profile lock: secret-profile-path', 'in use'],
    ['Timeout while reading private body', 'timed out'],
  ])('reports sanitized failure %s', async (error, expected) => {
    const tools = messagesTurnTools(async () => {
      throw new Error(error);
    });
    const result = await tools.call('messages_search', {}, signal());
    expect(result).toContain(expected);
    expect(result).not.toContain('secret-profile-path');
    expect(result).not.toContain('private body');
  });

  it('refuses cancelled or unknown references without opening a browser', async () => {
    const controller = new AbortController();
    controller.abort();
    const tools = messagesTurnTools(async () => {
      throw new Error('must not open');
    });
    expect(await tools.call('messages_search', { query: 'Alex' }, controller.signal)).toContain(
      'unavailable',
    );
  });
});
