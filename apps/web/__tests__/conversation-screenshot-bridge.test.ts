// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  issueConversationGmailGrant,
  issueConversationScreenshotGrant,
  issueConversationPdfGrant,
  verifyConversationGmailGrant,
} from '@/lib/core/gmail-grant';
import { POST } from '@/app/api/v1/internal/core/screenshot/route';

const mocks = vi.hoisted(() => ({
  turn: vi.fn(),
  lease: vi.fn(),
  stop: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
}));
vi.mock('@/lib/db/server', () => ({
  getDb: async () => ({
    coreRequest: { findFirst: mocks.turn },
    executionTaskQueue: { findFirst: mocks.lease },
    executionOrgStop: { findUnique: mocks.stop },
    coreAttachment: { count: mocks.count },
  }),
}));
vi.mock('@/lib/core/attachments/http', () => ({ attachmentsGate: () => ({}) }));
vi.mock('@/lib/core/attachments/service', () => ({ createAttachment: mocks.create }));

const identity = { requestId: 'cr_test', organizationId: 'org_test', actorId: 'owner_test' };
const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0x00);
function upload(
  grant = issueConversationScreenshotGrant(identity),
  bytes = jpeg,
  requestId = identity.requestId,
) {
  return POST(
    new Request('https://dev.example/api/v1/internal/core/screenshot?requestId=' + requestId, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + grant, 'Content-Type': 'image/jpeg' },
      body: bytes,
    }),
  );
}

describe('conversation screenshot bridge', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CORE_ENABLED', 'true');
    vi.stubEnv('ATTACHMENTS_ENABLED', 'true');
    vi.stubEnv('CORE_GMAIL_BRIDGE_SIGNING_KEY', 'a'.repeat(64));
    vi.stubEnv('OWNER_USER_ID', identity.actorId);
    vi.stubEnv('OWNER_ORGANIZATION_ID', identity.organizationId);
    mocks.turn.mockResolvedValue({ id: identity.requestId });
    mocks.lease.mockImplementation(async ({ where }: { where: { control?: string } }) =>
      where.control === 'cancel' ? null : { id: 'q6_cr_test' },
    );
    mocks.stop.mockResolvedValue(null);
    mocks.count.mockResolvedValue(0);
    mocks.create.mockResolvedValue({ attachmentId: 'att_result' });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('stores a PDF only under its own grant and returns its real attachment ID', async () => {
    const bytes = Uint8Array.from(Buffer.from('%PDF-1.7\n%%EOF'));
    const id = 'att_' + 'a'.repeat(32);
    mocks.create.mockResolvedValue({ attachmentId: id });
    const pdf = (grant: string | null, body = bytes) =>
      POST(
        new Request(
          'https://dev.example/api/v1/internal/core/screenshot?requestId=cr_test&kind=pdf',
          {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + grant,
              'Content-Type': 'application/pdf',
              'X-Rocket-File-Name': encodeURIComponent('MLS report.pdf'),
            },
            body,
          },
        ),
      );
    const grant = issueConversationPdfGrant(identity);
    expect(grant).not.toBe(issueConversationScreenshotGrant(identity));
    expect((await pdf(issueConversationScreenshotGrant(identity))).status).toBe(401);
    expect((await pdf(issueConversationGmailGrant(identity))).status).toBe(401);
    expect((await upload(grant)).status).toBe(401);
    expect((await pdf(grant, jpeg)).status).toBe(415);
    expect((await pdf(grant, new Uint8Array(4 * 1024 * 1024 + 1))).status).toBe(413);
    expect(mocks.create).not.toHaveBeenCalled();
    const response = await pdf(grant);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true, attachmentId: id });
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), expect.anything(), identity, {
      bytes: Buffer.from(bytes),
      origin: 'assistant_result',
      requestId: 'cr_test',
      producer: 'browser-pdf',
      fileName: 'MLS report.pdf',
    });
    vi.stubEnv('ATTACHMENTS_ENABLED', '');
    expect(issueConversationPdfGrant(identity)).toBeNull();
    expect((await pdf(grant)).status).toBe(401);
  });

  it('stores exactly the captured JPEG on the authenticated turn as an assistant result', async () => {
    const response = await upload();
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), expect.anything(), identity, {
      bytes: Buffer.from(jpeg),
      origin: 'assistant_result',
      requestId: identity.requestId,
      producer: 'browser-screenshot',
      fileName: 'browser-screenshot.jpg',
    });
    expect(mocks.turn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: identity.organizationId,
          actorId: identity.actorId,
          id: identity.requestId,
          status: 'running',
        }),
      }),
    );
  });

  it('separates screenshot and Gmail grants and refuses a different turn or owner', async () => {
    const grant = issueConversationScreenshotGrant(identity);
    const gmail = issueConversationGmailGrant(identity);
    expect(grant).toHaveLength(64);
    expect(grant).not.toBe(gmail);
    expect(verifyConversationGmailGrant(identity.requestId, 'Bearer ' + grant)).toBeNull();
    expect((await upload(gmail)).status).toBe(401);
    expect((await upload(grant, jpeg, 'cr_other')).status).toBe(401);
    expect((await upload(null)).status).toBe(401);
    expect(issueConversationScreenshotGrant({ ...identity, actorId: 'other' })).toBeNull();
    expect(issueConversationScreenshotGrant({ ...identity, organizationId: 'other' })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('refuses an inactive turn, absent lease, cancellation and organization stop', async () => {
    mocks.turn.mockResolvedValueOnce(null);
    expect((await upload()).status).toBe(403);
    mocks.lease.mockResolvedValueOnce(null);
    expect((await upload()).status).toBe(403);
    mocks.lease.mockResolvedValueOnce({ id: 'q6_cr_test' }).mockResolvedValueOnce({ id: 'cancel' });
    expect((await upload()).status).toBe(403);
    mocks.stop.mockResolvedValueOnce({ organizationId: identity.organizationId });
    expect((await upload()).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('rejects non-JPEG and oversized bytes and honors the existing per-turn limit', async () => {
    expect((await upload(undefined, Uint8Array.of(1, 2, 3))).status).toBe(415);
    expect((await upload(undefined, new Uint8Array(1_500_001))).status).toBe(413);
    mocks.count.mockResolvedValueOnce(10);
    expect((await upload()).status).toBe(429);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('does not issue grants when attachments are disabled and never confirms failed storage', async () => {
    mocks.create.mockRejectedValueOnce(new Error('private storage failure'));
    expect((await upload()).status).toBe(503);
    const grant = issueConversationScreenshotGrant(identity);
    vi.stubEnv('ATTACHMENTS_ENABLED', 'false');
    expect(issueConversationScreenshotGrant(identity)).toBeNull();
    expect((await upload(grant)).status).toBe(401);
    vi.stubEnv('CORE_ENABLED', 'false');
    expect((await upload(grant)).status).toBe(403);
  });
});
