// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoreChat } from '@/app/core/_components/core-chat';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

/**
 * Component tests for the /core chat against a mocked Core API. All data is synthetic.
 */

type Item = {
  requestId: string;
  parentRequestId: string | null;
  createdAt: string;
  status: string;
  kind: string;
  workflowId: string;
  message: string | null;
  answer: string | null;
  textRetained: boolean;
};

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

const calls: Call[] = [];
let handler: (call: Call) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function item(overrides: Partial<Item> & { requestId: string }): Item {
  return {
    parentRequestId: null,
    createdAt: '2026-12-15T20:00:00Z',
    status: 'completed',
    kind: 'ask',
    workflowId: 'step6.conversation',
    message: null,
    answer: null,
    textRetained: true,
    ...overrides,
  };
}

const TABLE_ANSWER = [
  'Here is a quick comparison:',
  '',
  '| Unit | Beds | Rent |',
  '| --- | --- | --- |',
  '| A | 1 | 2,100 |',
  '| B | 2 | 2,350 |',
  '',
  'B is the best value. Details: https://example.com/units',
].join('\n');

beforeEach(() => {
  calls.length = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  refresh.mockClear();
  handler = () => json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      return handler(call);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
});

function posts() {
  return calls.filter((c) => c.method === 'POST' && c.url === '/core/api/v1/core/turns');
}

async function type(text: string) {
  fireEvent.change(screen.getByLabelText('Message Rocket'), { target: { value: text } });
}

describe('/core chat', () => {
  it('opens straight into an empty conversation when no thread is remembered', async () => {
    render(<CoreChat />);
    expect(await screen.findByRole('heading', { name: 'What can I help with?' })).toBeTruthy();
    expect(screen.getByLabelText('Message Rocket')).toBeTruthy();
    expect(calls).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /attach/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Conversations' })).toBeTruthy();
  });

  it('sends a first message, shows progress in the thread, then the formatted answer', async () => {
    let polls = 0;
    handler = (call) => {
      if (call.method === 'POST') {
        return json({ requestId: 'req_1', status: 'pending', created: true }, 201);
      }
      polls += 1;
      return polls < 2
        ? json({ requestId: 'req_1', status: 'running' })
        : json({ requestId: 'req_1', status: 'completed', answer: TABLE_ANSWER });
    };
    render(<CoreChat />);
    await screen.findByRole('heading', { name: 'What can I help with?' });
    await type('Compare the three synthetic units for me.');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Got it. Starting…')).toBeTruthy();
    expect(screen.getByText('Compare the three synthetic units for me.')).toBeTruthy();
    expect(posts()[0].body).toMatchObject({
      kind: 'ask',
      message: 'Compare the three synthetic units for me.',
    });
    expect(posts()[0].body).not.toHaveProperty('parentRequestId');
    expect(String(posts()[0].body?.idempotencyKey).length).toBeGreaterThanOrEqual(8);

    expect(
      await screen.findByRole('table', undefined, { timeout: 6000 }),
      'table rendered',
    ).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Unit',
      'Beds',
      'Rent',
    ]);
    expect(screen.getByRole('link', { name: 'https://example.com/units' })).toBeTruthy();
    expect(window.localStorage.getItem('rocket.core.latestRequestId')).toBe('req_1');
  }, 15000);

  it('sends a follow-up with the newest request as parentRequestId', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_2');
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        return json({
          items: [
            item({ requestId: 'req_2', parentRequestId: 'req_1', message: 'Second', answer: 'B' }),
            item({ requestId: 'req_1', message: 'First', answer: 'A' }),
          ],
          nextCursor: null,
        });
      }
      return json({ requestId: 'req_3', status: 'completed', answer: 'ok', created: true }, 201);
    };
    render(<CoreChat />);
    expect(await screen.findByText('First')).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Conversation' });
    const texts = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '');
    expect(texts[0]).toContain('First');
    expect(texts[1]).toContain('Second');

    await type('And parking?');
    fireEvent.keyDown(screen.getByLabelText('Message Rocket'), { key: 'Enter' });
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({ parentRequestId: 'req_2', message: 'And parking?' });
  });

  it('cancels a running turn, and shows "It had already finished" on 409', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_9');
    let cancelStatus = 200;
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        return json({
          items: [item({ requestId: 'req_9', status: 'running', message: 'Draft the ad' })],
          nextCursor: null,
        });
      }
      if (call.url.startsWith('/core/api/v1/core/state')) {
        return json({
          requestId: 'req_9',
          status: cancelStatus === 409 ? 'completed' : 'running',
          answer: cancelStatus === 409 ? 'Here is the draft.' : null,
        });
      }
      if (call.body?.kind === 'cancel') {
        return cancelStatus === 409
          ? json(
              { error: { code: 'ALREADY_TERMINAL', message: 'That request already completed.' } },
              409,
            )
          : json({ requestId: 'cancel_1', status: 'completed', created: true }, 201);
      }
      return json({}, 500);
    };
    render(<CoreChat />);
    const cancelButton = await screen.findByRole('button', { name: 'Cancel' });
    expect(screen.getAllByText('Working on it…').length).toBeGreaterThan(0);
    cancelStatus = 409;
    fireEvent.click(cancelButton);
    expect(
      await screen.findByText('It had already finished, so nothing was cancelled.'),
    ).toBeTruthy();
    expect(posts()[0].body).toMatchObject({ kind: 'cancel', parentRequestId: 'req_9' });
    expect(await screen.findByText('Here is the draft.')).toBeTruthy();
  });

  it('offers Retry for an unsent message and reuses its idempotency key', async () => {
    let fail = true;
    handler = (call) => {
      if (call.method === 'POST' && fail) throw new TypeError('network');
      return json({ requestId: 'req_5', status: 'completed', answer: 'Sent.', created: true }, 201);
    };
    render(<CoreChat />);
    await screen.findByRole('heading', { name: 'What can I help with?' });
    await type('Hello');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Not sent: you’re offline.')).toBeTruthy();
    const firstKey = posts()[0].body?.idempotencyKey;
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Sent.')).toBeTruthy();
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body?.idempotencyKey).toBe(firstKey);
  });

  it('shows an inline approval with Reject, and reopens the remembered thread', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_a');
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        return json({
          items: [
            item({ requestId: 'req_a', status: 'awaiting_approval', message: 'Publish the ad' }),
          ],
          nextCursor: null,
        });
      }
      if (call.url.startsWith('/core/api/v1/core/state')) {
        return json({
          requestId: 'req_a',
          status: 'awaiting_approval',
          pendingApproval: {
            approvalId: 'ap_1',
            summary: 'Post the synthetic ad to the test site.',
            expiresAt: '2026-12-15T21:00:00Z',
            actionHash: 'hash_1',
          },
        });
      }
      if (call.url === '/core/api/v1/core/reject') {
        return json({ requestId: 'req_a', status: 'cancelled' });
      }
      return json({}, 500);
    };
    render(<CoreChat />);
    const card = await screen.findByRole('region', { name: 'Needs your approval' });
    expect(within(card).getByText('Post the synthetic ad to the test site.')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /approve|confirm/i })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/core/api/v1/core/reject')).toBe(true));
    expect(calls.find((c) => c.url === '/core/api/v1/core/reject')?.body).toEqual({
      approvalId: 'ap_1',
      actionHash: 'hash_1',
    });
    expect(await screen.findByText('Cancelled.')).toBeTruthy();
  });

  it('shows waiting for the execution computer and keeps Cancel', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_wait');
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        return json({
          items: [item({ requestId: 'req_wait', status: 'running', message: 'Need the worker' })],
          nextCursor: null,
        });
      }
      if (call.url.startsWith('/core/api/v1/core/state')) {
        return json({
          requestId: 'req_wait',
          status: 'running',
          executionAvailability: {
            state: 'waiting',
            title: 'Waiting for execution computer',
            detail:
              'This request is waiting for the execution computer to reconnect. You can cancel it.',
          },
        });
      }
      return json({}, 500);
    };
    render(<CoreChat />);
    expect((await screen.findAllByText('Waiting for execution computer')).length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getByText(
        'This request is waiting for the execution computer to reconnect. You can cancel it.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.queryByText('Working on it…')).toBeNull();
  });

  it('shows an intentional stop without promising reconnection', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_stop');
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        return json({
          items: [item({ requestId: 'req_stop', status: 'running', message: 'Need the worker' })],
          nextCursor: null,
        });
      }
      if (call.url.startsWith('/core/api/v1/core/state')) {
        return json({
          requestId: 'req_stop',
          status: 'running',
          executionAvailability: {
            state: 'stopped',
            title: 'Execution computer is stopped',
            detail:
              'The execution computer was stopped. This request will not resume on its own. You can cancel it.',
          },
        });
      }
      return json({}, 500);
    };
    render(<CoreChat />);
    expect((await screen.findAllByText('Execution computer is stopped')).length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        'The execution computer was stopped. This request will not resume on its own. You can cancel it.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Waiting for execution computer')).toBeNull();
  });

  it('pauses status checks while the page is hidden and refreshes on return', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_hide');
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        return json({
          items: [item({ requestId: 'req_hide', status: 'running', message: 'Keep working' })],
          nextCursor: null,
        });
      }
      if (call.url.startsWith('/core/api/v1/core/state')) {
        return json({ requestId: 'req_hide', status: 'running' });
      }
      return json({}, 500);
    };
    render(<CoreChat />);
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeTruthy();
    await waitFor(() =>
      expect(calls.some((c) => c.url.startsWith('/core/api/v1/core/state'))).toBe(true),
    );

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    fireEvent(document, new Event('visibilitychange'));
    const readsWhileHidden = calls.filter((c) =>
      c.url.startsWith('/core/api/v1/core/state'),
    ).length;
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(calls.filter((c) => c.url.startsWith('/core/api/v1/core/state'))).toHaveLength(
      readsWhileHidden,
    );
    expect(posts().some((c) => c.body?.kind === 'cancel')).toBe(false);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.url.startsWith('/core/api/v1/core/state')).length,
      ).toBeGreaterThan(readsWhileHidden),
    );
    expect(posts().some((c) => c.body?.kind === 'cancel')).toBe(false);
  });

  it('starts fresh when the remembered thread is gone', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'gone');
    render(<CoreChat />);
    expect(await screen.findByRole('heading', { name: 'What can I help with?' })).toBeTruthy();
    expect(window.localStorage.getItem('rocket.core.latestRequestId')).toBeNull();
  });

  it('keeps the unsent draft across a reload', async () => {
    window.localStorage.setItem('rocket.core.draft', 'Half-written message');
    render(<CoreChat />);
    await waitFor(() =>
      expect((screen.getByLabelText('Message Rocket') as HTMLTextAreaElement).value).toBe(
        'Half-written message',
      ),
    );
  });
});

describe('/core chat and the owner latest thread from the server', () => {
  function threads(map: Record<string, string>) {
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        const id = new URL(call.url, 'http://127.0.0.1').searchParams.get('requestId') ?? '';
        if (!(id in map)) return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
        return json({
          items: [item({ requestId: id, message: map[id], answer: `Answer to ${map[id]}` })],
          nextCursor: null,
        });
      }
      if (call.method === 'POST' && call.url === '/core/api/v1/core/turns') {
        return json({ requestId: 'req_sent', status: 'completed', created: true }, 201);
      }
      return json({ requestId: 'x', status: 'completed' });
    };
  }
  const conversationReads = () =>
    calls
      .filter((c) => c.url.startsWith('/core/api/v1/core/conversation'))
      .map((c) => new URL(c.url, 'http://127.0.0.1').searchParams.get('requestId'));

  it('opens the server latest thread on a browser that remembers nothing', async () => {
    threads({ req_server: 'From the phone' });
    render(<CoreChat serverLatest={{ known: true, requestId: 'req_server' }} />);
    expect(await screen.findByText('From the phone')).toBeTruthy();
    expect(window.localStorage.getItem('rocket.core.latestRequestId')).toBe('req_server');
  });

  it('opens the server latest thread when the remembered one differs, and keeps the draft', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_old');
    window.localStorage.setItem('rocket.core.draft', 'Unsent draft');
    threads({ req_old: 'Older thread', req_new: 'Newer thread from another device' });
    render(<CoreChat serverLatest={{ known: true, requestId: 'req_new' }} />);
    expect(await screen.findByText('Newer thread from another device')).toBeTruthy();
    expect(screen.queryByText('Older thread')).toBeNull();
    expect(conversationReads()).not.toContain('req_old');
    expect((screen.getByLabelText('Message Rocket') as HTMLTextAreaElement).value).toBe(
      'Unsent draft',
    );
    expect(window.localStorage.getItem('rocket.core.latestRequestId')).toBe('req_new');
  });

  it('keeps the remembered thread when the server could not read the latest', async () => {
    window.localStorage.setItem('rocket.core.latestRequestId', 'req_local');
    threads({ req_local: 'Remembered thread' });
    render(<CoreChat serverLatest={{ known: false, requestId: null }} />);
    expect(await screen.findByText('Remembered thread')).toBeTruthy();
  });

  it('stays empty after New conversation, even when reopened, until a message is sent', async () => {
    threads({ req_server: 'Earlier thread' });
    const first = render(<CoreChat serverLatest={{ known: true, requestId: 'req_server' }} />);
    await screen.findByText('Earlier thread');
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(await screen.findByRole('heading', { name: 'What can I help with?' })).toBeTruthy();
    first.unmount();

    render(<CoreChat serverLatest={{ known: true, requestId: 'req_server' }} />);
    expect(await screen.findByRole('heading', { name: 'What can I help with?' })).toBeTruthy();
    expect(screen.queryByText('Earlier thread')).toBeNull();

    await type('Start something new');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(window.localStorage.getItem('rocket.core.latestRequestId')).toBe('req_sent'),
    );
    expect(posts()[0].body).not.toHaveProperty('parentRequestId');
    expect(window.sessionStorage.getItem('rocket.core.newConversation')).toBeNull();
  });

  it('checks the server latest thread again when the tab comes back', async () => {
    threads({ req_server: 'Earlier thread' });
    render(<CoreChat serverLatest={{ known: true, requestId: 'req_server' }} />);
    await screen.findByText('Earlier thread');
    fireEvent(document, new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalled();
  });

  it('switches to a newer latest thread when the server reports one on return', async () => {
    threads({ req_server: 'Earlier thread', req_elsewhere: 'Continued elsewhere' });
    const view = render(<CoreChat serverLatest={{ known: true, requestId: 'req_server' }} />);
    await screen.findByText('Earlier thread');
    view.rerender(<CoreChat serverLatest={{ known: true, requestId: 'req_elsewhere' }} />);
    expect(await screen.findByText('Continued elsewhere')).toBeTruthy();
    expect(screen.queryByText('Earlier thread')).toBeNull();
  });

  it('reopens a previous conversation from the list after New conversation', async () => {
    threads({ req_server: 'Earlier thread', req_old: 'Phone conversation' });
    handler = (call) => {
      if (call.url.startsWith('/core/api/v1/core/conversations')) {
        return json({
          items: [
            {
              requestId: 'req_server',
              updatedAt: '2026-12-20T18:00:00Z',
              preview: 'Earlier thread',
              textRetained: true,
            },
            {
              requestId: 'req_old',
              updatedAt: '2026-12-19T18:00:00Z',
              preview: 'Phone conversation',
              textRetained: true,
            },
          ],
        });
      }
      if (call.url.startsWith('/core/api/v1/core/conversation')) {
        const id = new URL(call.url, 'http://127.0.0.1').searchParams.get('requestId') ?? '';
        const map: Record<string, string> = {
          req_server: 'Earlier thread',
          req_old: 'Phone conversation',
        };
        if (!(id in map)) return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
        return json({
          items: [item({ requestId: id, message: map[id], answer: `Answer to ${map[id]}` })],
          nextCursor: null,
        });
      }
      return json({ requestId: 'x', status: 'completed' });
    };
    render(<CoreChat serverLatest={{ known: true, requestId: 'req_server' }} />);
    await screen.findByText('Earlier thread');
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(await screen.findByRole('heading', { name: 'What can I help with?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Conversations' }));
    fireEvent.click(await screen.findByRole('button', { name: /Phone conversation/ }));
    expect(await screen.findByText('Phone conversation')).toBeTruthy();
    expect(window.sessionStorage.getItem('rocket.core.newConversation')).toBeNull();
    expect(window.localStorage.getItem('rocket.core.latestRequestId')).toBe('req_old');
  });
});

describe('/core desktop attachments', () => {
  it('hides attach controls unless attachments are enabled', async () => {
    render(<CoreChat attachmentsEnabled={false} />);
    await screen.findByRole('heading', { name: 'What can I help with?' });
    expect(screen.queryByRole('button', { name: 'Attach photo or document' })).toBeNull();
  });

  it('displays a screenshot from the terminal state poll in the assistant answer', async () => {
    const shot = {
      attachmentId: 'att_0123456789abcdef0123456789abcdef',
      kind: 'image',
      contentType: 'image/jpeg',
      fileName: 'browser-screenshot.jpg',
      origin: 'assistant_result',
      producer: 'browser-screenshot',
      available: true,
    };
    handler = (call) => {
      if (call.method === 'POST') return json({ requestId: 'req_shot', status: 'running' }, 201);
      if (call.url.includes('/state?')) {
        return json({
          requestId: 'req_shot',
          status: 'completed',
          answer: 'Here is the page.',
          resultAttachments: [shot],
        });
      }
      if (call.url.endsWith(shot.attachmentId)) {
        return json({ available: true, downloadUrl: 'https://example.com/private-screenshot.jpg' });
      }
      return json({}, 404);
    };
    render(<CoreChat attachmentsEnabled />);
    await screen.findByRole('heading', { name: 'What can I help with?' });
    await type('Show the browser.');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Here is the page.', undefined, { timeout: 4000 })).toBeTruthy();
    const image = await screen.findByRole('img', { name: 'Browser screenshot' }, { timeout: 4000 });
    expect(image.getAttribute('src')).toBe('https://example.com/private-screenshot.jpg');
    expect(screen.queryByRole('button', { name: /browser-screenshot\.jpg/ })).toBeNull();
  });

  it('uploads a picked file and sends its id with the ask', async () => {
    handler = (call) => {
      if (call.url === '/core/api/v1/core/attachments' && call.method === 'POST') {
        return json({ attachmentId: 'att_0123456789abcdef0123456789abcdef' }, 201);
      }
      if (call.method === 'POST' && call.url === '/core/api/v1/core/turns') {
        return json({ requestId: 'req_att', status: 'completed', created: true }, 201);
      }
      return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    };
    render(<CoreChat attachmentsEnabled />);
    await screen.findByRole('heading', { name: 'What can I help with?' });
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], 'kitchen.jpg', {
      type: 'image/jpeg',
    });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText(/kitchen\.jpg/)).toBeTruthy();
    await type('See the kitchen');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({
      message: 'See the kitchen',
      attachmentIds: ['att_0123456789abcdef0123456789abcdef'],
    });
    expect(
      calls.some((c) => c.url === '/core/api/v1/core/attachments' && c.method === 'POST'),
    ).toBe(true);
  });
});
