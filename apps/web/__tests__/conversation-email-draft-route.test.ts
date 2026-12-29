// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/v1/core/email-draft/route';
import {
  readConversationEmailDraft,
  decideConversationEmailDraft,
} from '@/lib/gmail/conversation-email-draft';

vi.mock('@/lib/gmail/route-context', () => ({
  runOwnerGmailRoute: async (_request: Request, handler: (ctx: unknown) => Promise<Response>) =>
    handler({}),
}));
vi.mock('@/lib/gmail/conversation-email-draft', () => ({
  readConversationEmailDraft: vi.fn(async () => ({ status: 'draft' })),
  decideConversationEmailDraft: vi.fn(async () => ({ status: 'accepted' })),
}));

const url = 'https://dev.example.com/api/v1/core/email-draft';
function post(origin: string, body: unknown) {
  return new Request(url, {
    method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('conversation email draft route', () => {
  it('is off by default and when Core is off', async () => {
    vi.stubEnv('CORE_ENABLED', 'true');
    vi.stubEnv('CORE_EMAIL_DRAFT_CARD', 'false');
    expect((await GET(new Request(url + '?requestId=cr_test'))).status).toBe(404);
    expect(decideConversationEmailDraft).not.toHaveBeenCalled();
  });
  it('GET never invokes an external decision', async () => {
    vi.stubEnv('CORE_ENABLED', 'true');
    vi.stubEnv('CORE_EMAIL_DRAFT_CARD', 'true');
    expect((await GET(new Request(url + '?requestId=cr_test'))).status).toBe(200);
    expect(readConversationEmailDraft).toHaveBeenCalledOnce();
    expect(decideConversationEmailDraft).not.toHaveBeenCalled();
  });
  it('refuses cross-origin decisions and invalid action values', async () => {
    vi.stubEnv('CORE_ENABLED', 'true');
    vi.stubEnv('CORE_EMAIL_DRAFT_CARD', 'true');
    const body = { requestId: 'cr_test', action: 'send', from: 'owner@example.com', draft: {} };
    expect((await POST(post('https://other.example.com', body))).status).toBe(403);
    expect((await POST(post('https://dev.example.com', { ...body, action: 'auto' }))).status).toBe(
      400,
    );
    expect(decideConversationEmailDraft).not.toHaveBeenCalled();
    expect((await POST(post('https://dev.example.com', body))).status).toBe(200);
    expect(decideConversationEmailDraft).toHaveBeenCalledOnce();
  });
});
