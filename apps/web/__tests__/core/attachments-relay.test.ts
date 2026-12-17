// @vitest-environment node
/**
 * Relay file exchange: signed links out, and returned edited photos or generated
 * documents verified before they appear on the turn. Synthetic bytes only.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as upload } from '@/app/api/v1/core/attachments/route';
import { GET as getOne } from '@/app/api/v1/core/attachments/[attachmentId]/route';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import {
  MemoryAttachmentStorage,
  SupabaseAttachmentStorage,
  setAttachmentStorageForTests,
} from '@/lib/core/attachments/storage';
import {
  completeRelayReturn,
  expireRelayReturns,
  recordInlineRelayReturn,
  relayOutboundFiles,
  reserveRelayReturn,
} from '@/lib/core/attachments/relay';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_relay_1',
  role: 'owner' as const,
  displayName: 'Owner',
};
const actor = { organizationId: owner.organizationId, actorId: owner.ownerId };
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const PDF = new TextEncoder().encode('%PDF-1.7\n% synthetic generated document\n');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('relay file exchange', () => {
  let db: TestDatabase;
  let storage: MemoryAttachmentStorage;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    storage = new MemoryAttachmentStorage();
    setAttachmentStorageForTests(storage);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    process.env.ATTACHMENTS_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    delete process.env.ATTACHMENTS_ENABLED;
    setAttachmentStorageForTests(null);
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  const client = () => db.prisma as never;

  async function turnWithPhoto() {
    const form = new FormData();
    form.append(
      'file',
      new File([new Uint8Array(JPEG)], 'living-room.jpg', { type: 'image/jpeg' }),
    );
    const up = await upload(
      new Request('http://127.0.0.1:3108/api/v1/core/attachments', { method: 'POST', body: form }),
    );
    const id = ((await up.json()) as { attachmentId: string }).attachmentId;
    const sent = await turn(
      new Request('http://127.0.0.1:3108/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: 'relay-ask-000001',
          kind: 'ask',
          message: 'Brighten this synthetic photo.',
          attachmentIds: [id],
        }),
      }),
    );
    expect(sent.status).toBe(201);
    return { id, requestId: ((await sent.json()) as { requestId: string }).requestId };
  }

  it('mints a one-time signed upload link through the Supabase adapter (mocked fetch)', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return Response.json({
        url: '/object/upload/sign/core-attachments/core-pending/o/a/att_00000000000000000000000000000001?token=synthetic-upload',
      });
    }) as unknown as typeof fetch;
    const supa = new SupabaseAttachmentStorage({
      url: 'https://project.example.invalid',
      serviceKey: 'k',
      bucket: 'core-attachments',
      fetch: impl,
    });
    const signed = await supa.signedUploadUrl(
      'core-pending/o/a/att_00000000000000000000000000000001',
    );
    expect(calls[0]?.url).toBe(
      'https://project.example.invalid/storage/v1/object/upload/sign/core-attachments/core-pending/o/a/att_00000000000000000000000000000001',
    );
    expect(signed.token).toBe('synthetic-upload');
    expect(signed.url).toContain('/storage/v1/object/upload/sign/');
  });

  it("sends a turn's files out as short-lived signed links with their sha256", async () => {
    const { id, requestId } = await turnWithPhoto();
    const now = new Date();
    const files = await relayOutboundFiles(client(), storage, actor, requestId, now);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      attachmentId: id,
      contentType: 'image/jpeg',
      sha256: sha(JPEG),
    });
    expect(files[0]?.url).toMatch(/^local-memory:\/\/attachment\//);
    expect(Date.parse(files[0]!.urlExpiresAt) - now.getTime()).toBe(900_000);
    const other = await relayOutboundFiles(
      client(),
      storage,
      { ...actor, actorId: 'owner-2' },
      requestId,
    );
    expect(other).toEqual([]);
  });

  it('verifies an uploaded return and attaches it to the turn as an assistant result', async () => {
    const { id, requestId } = await turnWithPhoto();
    const slot = await reserveRelayReturn(client(), storage, actor, {
      requestId,
      producer: 'photo-edit:run-7f3a',
      derivedFromId: id,
      fileName: 'living-room-edited.png',
    });
    expect(slot.uploadUrl).toContain('core-pending/');
    // Hidden while pending.
    const pending = await getOne(new Request('http://127.0.0.1:3108/x'), {
      params: Promise.resolve({ attachmentId: slot.attachmentId }),
    });
    expect(await pending.json()).toMatchObject({ available: false, downloadUrl: null });

    // The bot uploads to the pending key.
    await storage.put(
      `core-pending/${owner.organizationId}/${owner.ownerId}/${slot.attachmentId}`,
      PNG,
      'image/png',
    );
    const done = await completeRelayReturn(client(), storage, actor, {
      attachmentId: slot.attachmentId,
      sha256: sha(PNG),
    });
    expect(done).toMatchObject({
      attachmentId: slot.attachmentId,
      origin: 'assistant_result',
      producer: 'photo-edit:run-7f3a',
      derivedFromAttachmentId: id,
      contentType: 'image/png',
      requestId,
      available: true,
    });
    expect([...storage.objects.keys()].some((k) => k.startsWith('core-pending/'))).toBe(false);
    expect(
      storage.objects.has(`core/${owner.organizationId}/${owner.ownerId}/${slot.attachmentId}`),
    ).toBe(true);
    const page = (await (
      await conversation(
        new Request(`http://127.0.0.1:3108/api/v1/core/conversation?requestId=${requestId}`),
      )
    ).json()) as { items: Array<{ resultAttachments: Array<{ attachmentId: string }> }> };
    expect(page.items[0]?.resultAttachments.map((a) => a.attachmentId)).toEqual([
      slot.attachmentId,
    ]);
    await expect(
      completeRelayReturn(client(), storage, actor, { attachmentId: slot.attachmentId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('discards a return whose bytes, type, or hash do not check out', async () => {
    const { requestId } = await turnWithPhoto();
    const bad = await reserveRelayReturn(client(), storage, actor, {
      requestId,
      producer: 'ad-draft:bot-research',
    });
    const key = `core-pending/${owner.organizationId}/${owner.ownerId}/${bad.attachmentId}`;
    await expect(
      completeRelayReturn(client(), storage, actor, { attachmentId: bad.attachmentId }),
    ).rejects.toMatchObject({ code: 'NOT_AVAILABLE' });
    await storage.put(key, new TextEncoder().encode('<svg/>'), 'image/svg+xml');
    await expect(
      completeRelayReturn(client(), storage, actor, { attachmentId: bad.attachmentId }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
    expect(storage.objects.has(key)).toBe(false);

    const mismatch = await reserveRelayReturn(client(), storage, actor, {
      requestId,
      producer: 'ad-draft',
    });
    await storage.put(
      `core-pending/${owner.organizationId}/${owner.ownerId}/${mismatch.attachmentId}`,
      PDF,
      'application/pdf',
    );
    await expect(
      completeRelayReturn(client(), storage, actor, {
        attachmentId: mismatch.attachmentId,
        sha256: 'f'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: 'NOT_AVAILABLE' });
  });

  it('records an inline (base64) return, such as a generated document', async () => {
    const { requestId } = await turnWithPhoto();
    const doc = await recordInlineRelayReturn(client(), storage, actor, {
      requestId,
      producer: 'ad-draft:run-22',
      bytes: PDF,
      fileName: 'draft-ad.pdf',
      sha256: sha(PDF),
    });
    expect(doc).toMatchObject({
      kind: 'document',
      origin: 'assistant_result',
      producer: 'ad-draft:run-22',
    });
    await expect(
      recordInlineRelayReturn(client(), storage, actor, {
        requestId,
        producer: 'ad-draft',
        bytes: PDF,
        sha256: '0'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: 'NOT_AVAILABLE' });
    await expect(
      reserveRelayReturn(
        client(),
        storage,
        { ...actor, actorId: 'owner-2' },
        {
          requestId,
          producer: 'photo-edit',
        },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('expires return slots nobody completed', async () => {
    const { requestId } = await turnWithPhoto();
    const slot = await reserveRelayReturn(client(), storage, actor, {
      requestId,
      producer: 'photo-edit',
    });
    expect(await expireRelayReturns(client(), storage, owner.organizationId)).toBe(0);
    const later = new Date(Date.now() + 2 * 3_600_000);
    expect(await expireRelayReturns(client(), storage, owner.organizationId, later)).toBe(1);
    const row = await db.prisma.coreAttachment.findUniqueOrThrow({
      where: { id: slot.attachmentId },
    });
    expect(row.removedAt).not.toBeNull();
  });
});
