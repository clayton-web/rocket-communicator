// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractMessageIdsFromHistory,
  getMessage,
  getProfile,
  listHistory,
  listMessages,
  createDraft,
  getDraft,
  updateDraft,
} from '@/lib/gmail/gmail-api-client';
import { GmailSyncError } from '@/lib/gmail/sync-errors';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('A5.4 Gmail API client', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('getProfile returns historyId as a string', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        emailAddress: 'owner@example.com',
        historyId: 9876543210987,
      }),
    );

    const profile = await getProfile('access_token_value');
    expect(profile.historyId).toBe('9876543210987');
    expect(typeof profile.historyId).toBe('string');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer access_token_value',
        }),
      }),
    );
  });

  it('listMessages requests Inbox with an after query and does not treat 404 as invalid_history', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        messages: [{ id: 'msg_a', threadId: 'thr_a' }],
        nextPageToken: 'page_2',
      }),
    );

    const page = await listMessages({
      accessToken: 't',
      labelIds: ['INBOX'],
      q: 'after:1700000000',
      maxResults: 100,
    });
    expect(page.messages).toEqual([{ id: 'msg_a', threadId: 'thr_a' }]);
    expect(page.nextPageToken).toBe('page_2');
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain('/messages?');
    expect(url).toContain('labelIds=INBOX');
    expect(url).toContain('q=after%3A1700000000');

    fetchMock.mockResolvedValueOnce(new Response('not found', { status: 404 }));
    await expect(listMessages({ accessToken: 't', labelIds: ['INBOX'] })).rejects.toMatchObject({
      code: 'unknown',
    });
  });

  it('listHistory maps 404 to invalid_history', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));

    await expect(listHistory({ accessToken: 't', startHistoryId: '100' })).rejects.toMatchObject({
      code: 'invalid_history',
    });
  });

  it('maps 429 to rate_limited', async () => {
    fetchMock.mockResolvedValue(new Response('slow down', { status: 429 }));

    await expect(getProfile('t')).rejects.toMatchObject({ code: 'rate_limited' });
    expect(GmailSyncError).toBeTruthy();
  });

  it('maps HTTP 403 userRateLimitExceeded on getMessage to rate_limited without leaking the body', async () => {
    const bodyText = JSON.stringify({
      error: {
        code: 403,
        message: 'User Rate Limit Exceeded for owner@example.com token=ya29.secret',
        errors: [{ reason: 'userRateLimitExceeded', domain: 'usageLimits' }],
        status: 'RESOURCE_EXHAUSTED',
      },
    });
    fetchMock.mockResolvedValue(new Response(bodyText, { status: 403 }));

    let caught: unknown;
    try {
      await getMessage({ accessToken: 't', messageId: 'msg_rate' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GmailSyncError);
    expect(caught).toMatchObject({
      code: 'rate_limited',
      retryable: true,
      httpStatus: 403,
      googleReason: 'userRateLimitExceeded',
    });
    expect((caught as GmailSyncError).message).toBe('Gmail rate limit exceeded.');
    expect((caught as GmailSyncError).message).not.toContain(bodyText);
    expect((caught as GmailSyncError).message).not.toMatch(/ya29|owner@example.com/i);
  });

  it('maps HTTP 403 insufficientPermissions on getMessage to needs_reauth', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Insufficient Permission',
            errors: [{ reason: 'insufficientPermissions' }],
          },
        }),
        { status: 403 },
      ),
    );

    await expect(getMessage({ accessToken: 't', messageId: 'msg_denied' })).rejects.toMatchObject({
      code: 'needs_reauth',
      retryable: false,
      httpStatus: 403,
      googleReason: 'insufficientPermissions',
    });
  });

  it('extractMessageIdsFromHistory dedupes Inbox additions and removals', () => {
    const ids = extractMessageIdsFromHistory([
      {
        id: '1',
        messagesAdded: [{ message: { id: 'msg_a' } }, { message: { id: 'msg_b' } }],
      },
      {
        id: '2',
        messagesAdded: [{ message: { id: 'msg_a' } }],
        labelsAdded: [
          { message: { id: 'msg_c' }, labelIds: ['INBOX'] },
          { message: { id: 'msg_d' }, labelIds: ['STARRED'] },
          { message: { id: 'msg_b' }, labelIds: ['INBOX', 'UNREAD'] },
        ],
        labelsRemoved: [
          { message: { id: 'msg_e' }, labelIds: ['INBOX'] },
          { message: { id: 'msg_f' }, labelIds: ['STARRED'] },
        ],
      },
    ]);

    expect(ids).toEqual(['msg_a', 'msg_b', 'msg_c', 'msg_e']);
  });

  it('does not fetch messages solely because a non-Inbox label changed', () => {
    const ids = extractMessageIdsFromHistory([
      {
        id: '3',
        labelsAdded: [{ message: { id: 'msg_label_only' }, labelIds: ['Label_craigslist'] }],
        labelsRemoved: [{ message: { id: 'msg_label_gone' }, labelIds: ['Label_craigslist'] }],
      },
    ]);
    expect(ids).toEqual([]);
  });

  it('fetches a message when an allow-listed label is added later', () => {
    const ids = extractMessageIdsFromHistory(
      [
        {
          id: '4',
          labelsAdded: [{ message: { id: 'msg_later_label' }, labelIds: ['Label_craigslist'] }],
        },
      ],
      ['Label_craigslist'],
    );
    expect(ids).toEqual(['msg_later_label']);
  });

  it('aborts a hung Gmail read after the bounded timeout', async () => {
    fetchMock.mockImplementation(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );

    await expect(
      getMessage({ accessToken: 't', messageId: 'msg_slow', timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: 'network_failure' });
  });

  it('getMessage maps 404 to malformed_message', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));

    await expect(getMessage({ accessToken: 't', messageId: 'msg_gone' })).rejects.toMatchObject({
      code: 'malformed_message',
    });
  });

  it('getMessage uses format=full and never calls the attachments endpoint', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        id: 'msg_1',
        threadId: 'thread_1',
        labelIds: ['INBOX'],
        internalDate: '1',
        payload: { mimeType: 'text/plain', body: { data: 'YQ' } },
      }),
    );

    const message = await getMessage({ accessToken: 't', messageId: 'msg_1' });
    expect(message.id).toBe('msg_1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain('/messages/msg_1?');
    expect(url).toContain('format=full');
    expect(url).toContain('fields=');
    expect(url).not.toContain('/attachments/');
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toContain('/attachments/');
    }
  });

  it('creates and updates drafts without calling send endpoints', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: 'draft_1', message: { id: 'msg_1' } }));
    await createDraft({
      accessToken: 't',
      raw: 'abc',
      rawMime: 'MIME',
      threadId: 'thread_1',
      useUpload: false,
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('/send');

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: 'draft_1', message: { id: 'msg_1' } }));
    await createDraft({
      accessToken: 't',
      raw: 'abc',
      rawMime: 'MIME-LARGE',
      useUpload: true,
    });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      'https://gmail.googleapis.com/upload/gmail/v1/users/me/drafts?uploadType=multipart',
    );

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: 'draft_1', message: { id: 'msg_2' } }));
    await updateDraft({
      accessToken: 't',
      draftId: 'draft_1',
      raw: 'abc',
      rawMime: 'MIME',
      useUpload: false,
    });
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain('/drafts/draft_1');
    expect(String(fetchMock.mock.calls[2]?.[0])).not.toContain('/send');

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { id: 'draft_1', message: { id: 'msg_2', payload: {} } }),
    );
    const draft = await getDraft({ accessToken: 't', draftId: 'draft_1' });
    expect(draft.id).toBe('draft_1');
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain('format=full');
  });
});
