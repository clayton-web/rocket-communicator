// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueConversationGmailGrant, verifyConversationGmailGrant } from '@/lib/core/gmail-grant';
import { POST } from '@/app/api/v1/internal/core/gmail/route';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  lease: vi.fn(),
  stop: vi.fn(),
  token: vi.fn(),
  list: vi.fn(),
  message: vi.fn(),
}));
vi.mock('@/lib/db/server', () => ({
  getDb: async () => ({
    coreRequest: { findFirst: mocks.request },
    executionTaskQueue: { findFirst: mocks.lease },
    executionOrgStop: { findUnique: mocks.stop },
  }),
}));
vi.mock('@/lib/gmail/email-intelligence-review-service', () => ({
  loadOwnerGmailAccessToken: mocks.token,
}));
vi.mock('@/lib/gmail/gmail-api-client', () => ({
  listMessages: mocks.list,
  getMessage: mocks.message,
}));
const identity = { requestId: 'cr_test', organizationId: 'org_test', actorId: 'owner_test' };
function call(body: Record<string, unknown>, grant = issueConversationGmailGrant(identity)) {
  return POST(
    new Request('https://dev.example/api/v1/internal/core/gmail', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + grant },
      body: JSON.stringify({ requestId: identity.requestId, ...body }),
    }),
  );
}

describe('conversation Gmail bridge', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CORE_GMAIL_BRIDGE_SIGNING_KEY', 'a'.repeat(64));
    vi.stubEnv('OWNER_USER_ID', identity.actorId);
    vi.stubEnv('OWNER_ORGANIZATION_ID', identity.organizationId);
    mocks.request.mockResolvedValue({ id: identity.requestId });
    mocks.lease.mockImplementation(async ({ where }: { where: { control?: string } }) =>
      where.control === 'cancel' ? null : { id: 'q6_cr_test' },
    );
    mocks.stop.mockResolvedValue(null);
    mocks.token.mockResolvedValue({ accessToken: 'mock-access-token', accountId: 'account' });
    mocks.list.mockResolvedValue({ messages: [{ id: 'msg1' }], nextPageToken: 'next' });
    mocks.message.mockResolvedValue({
      id: 'msg1',
      internalDate: '1767000000000',
      payload: {
        headers: [
          { name: 'From', value: 'sender@example.com' },
          { name: 'Subject', value: 'Listing' },
        ],
        mimeType: 'text/plain',
        body: { data: Buffer.from('123 Example Street').toString('base64url') },
      },
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('binds the grant to the pinned owner, organization and request', () => {
    const grant = issueConversationGmailGrant(identity);
    expect(grant).toHaveLength(64);
    expect(verifyConversationGmailGrant(identity.requestId, 'Bearer ' + grant)).toEqual(identity);
    expect(verifyConversationGmailGrant('cr_other', 'Bearer ' + grant)).toBeNull();
    expect(issueConversationGmailGrant({ ...identity, actorId: 'other' })).toBeNull();
    expect(issueConversationGmailGrant({ ...identity, organizationId: 'other' })).toBeNull();
    vi.stubEnv('OWNER_USER_ID', '');
    expect(verifyConversationGmailGrant(identity.requestId, 'Bearer ' + grant)).toBeNull();
  });

  it('searches the mailbox (not only Inbox) and returns metadata previews, not credentials or bodies', async () => {
    const response = await call({ operation: 'search', query: 'Hastings' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const result = await response.json();
    expect(result).toMatchObject({
      messages: [{ id: 'msg1', subject: 'Listing' }],
      nextPageToken: 'next',
    });
    expect(JSON.stringify(result)).not.toContain('123 Example Street');
    expect(JSON.stringify(result)).not.toContain('mock-access-token');
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ labelIds: [], q: 'Hastings', maxResults: 5 }),
    );
    expect(mocks.message).toHaveBeenCalledWith(expect.objectContaining({ metadataOnly: true }));
  });

  it('returns a bounded normalized excerpt for a selected message', async () => {
    const response = await call({ operation: 'read', messageId: 'msg1' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'msg1', text: '123 Example Street' });
  });

  it('returns exact attachment references and reply recipients without file bytes', async () => {
    mocks.message.mockResolvedValue({
      id: 'msg1',
      internalDate: '1767000000000',
      payload: {
        headers: [
          { name: 'From', value: 'Sender <sender@example.com>' },
          { name: 'To', value: 'owner@example.com' },
          { name: 'Cc', value: 'reviewer@example.com' },
          { name: 'Reply-To', value: 'team@example.com' },
          { name: 'Bcc', value: 'private@example.com' },
        ],
        mimeType: 'multipart/mixed',
        parts: [
          {
            filename: '2.2 PDS_signed.pdf',
            mimeType: 'application/pdf',
            body: { attachmentId: 'source_att', size: 42 },
          },
        ],
      },
    });
    const result = await (await call({ operation: 'read', messageId: 'msg1' })).json();
    expect(result).toMatchObject({
      cc: ['reviewer@example.com'],
      replyTo: ['team@example.com'],
      attachments: [
        {
          attachmentId: 'source_att',
          filename: '2.2 PDS_signed.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 42,
        },
      ],
    });
    expect(result).not.toHaveProperty('bcc');
    expect(JSON.stringify(result)).not.toContain('private@example.com');
  });

  it('refuses forged, replayed and missing grants without loading OAuth', async () => {
    expect((await call({ operation: 'read', messageId: 'msg1' }, 'b'.repeat(64))).status).toBe(401);
    expect(
      (await call({ requestId: 'cr_other', operation: 'read', messageId: 'msg1' })).status,
    ).toBe(401);
    expect((await call({ operation: 'read', messageId: 'msg1' }, null)).status).toBe(401);
    expect(mocks.token).not.toHaveBeenCalled();
  });

  it('refuses an inactive request or stopped organization', async () => {
    mocks.request.mockResolvedValue(null);
    expect((await call({ operation: 'read', messageId: 'msg1' })).status).toBe(403);
    mocks.request.mockResolvedValue({ id: identity.requestId });
    mocks.stop.mockResolvedValue({ organizationId: identity.organizationId });
    expect((await call({ operation: 'read', messageId: 'msg1' })).status).toBe(403);
    expect(mocks.token).not.toHaveBeenCalled();
  });

  it('refuses non-read operations and malformed input', async () => {
    expect((await call({ operation: 'send', messageId: 'msg1' })).status).toBe(400);
    expect((await call({ operation: 'search', query: '' })).status).toBe(400);
    expect(mocks.token).not.toHaveBeenCalled();
  });
});
