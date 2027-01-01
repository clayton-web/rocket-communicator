// @vitest-environment node
/**
 * Core attachments (pt23u item 2): upload, list, read, and association with an ask turn.
 * Synthetic bytes only; storage is the in-memory adapter.
 */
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
import { POST as upload, GET as list } from '@/app/api/v1/core/attachments/route';
import { GET as getOne } from '@/app/api/v1/core/attachments/[attachmentId]/route';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import {
  ATTACHMENT_MAX_BYTES,
  UNSENT_ATTACHMENTS_MAX,
  detectContentType,
  sanitizeFileName,
} from '@/lib/core/attachments/limits';
import {
  MemoryAttachmentStorage,
  setAttachmentStorageForTests,
} from '@/lib/core/attachments/storage';
import { createAttachment, resultAttachmentsForTurn } from '@/lib/core/attachments/service';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_att_1',
  role: 'owner' as const,
  displayName: 'Owner',
};
const otherActor = { ...owner, ownerId: 'owner-2' };
const otherOrg = { ...owner, organizationId: 'org_att_2' };

const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const PDF = new TextEncoder().encode('%PDF-1.7\n% synthetic test document\n');
const HEIC = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0]);
const WEBP = new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ');

function uploadRequest(bytes: Uint8Array, name: string, type = 'image/jpeg'): Request {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], name, { type }));
  return new Request('http://127.0.0.1:3108/api/v1/core/attachments', {
    method: 'POST',
    body: form,
  });
}

function get(path: string): Request {
  return new Request(`http://127.0.0.1:3108${path}`);
}

function postTurn(body: unknown): Request {
  return new Request('http://127.0.0.1:3108/api/v1/core/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function params(attachmentId: string) {
  return { params: Promise.resolve({ attachmentId }) };
}

describe('attachment limits', () => {
  it('detects allowed types from leading bytes only', () => {
    expect(detectContentType(JPEG)).toBe('image/jpeg');
    expect(detectContentType(PNG)).toBe('image/png');
    expect(detectContentType(PDF)).toBe('application/pdf');
    expect(detectContentType(HEIC)).toBe('image/heic');
    expect(detectContentType(WEBP)).toBe('image/webp');
    expect(detectContentType(new TextEncoder().encode('GIF89a....'))).toBeNull();
    expect(detectContentType(new TextEncoder().encode('<svg xmlns="x"/>'))).toBeNull();
    expect(detectContentType(new Uint8Array([0x4d, 0x5a, 0x90, 0]))).toBeNull();
  });

  it('sanitizes display names and never keeps a directory part', () => {
    expect(sanitizeFileName('../../etc/unit 4.jpg', 'image/jpeg')).toBe('unit 4.jpg');
    expect(sanitizeFileName('C:\\photos\\kitchen.png', 'image/png')).toBe('kitchen.png');
    expect(sanitizeFileName('<script>.pdf', 'application/pdf')).toBe('script.pdf');
    expect(sanitizeFileName('', 'image/heic')).toBe('attachment.heic');
    expect(sanitizeFileName('a'.repeat(400), 'image/jpeg')).toHaveLength(200);
  });
});

describe('attachment routes', () => {
  let db: TestDatabase;
  let storage: MemoryAttachmentStorage;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    storage = new MemoryAttachmentStorage();
    setAttachmentStorageForTests(storage);
    vi.mocked(requireOwnerSession).mockReset();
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

  async function uploaded(bytes = JPEG, name = 'front-room.jpg') {
    const response = await upload(uploadRequest(bytes, name));
    expect(response.status).toBe(201);
    return (await response.json()) as { attachmentId: string; [key: string]: unknown };
  }

  it('is off unless both flags are on, and unavailable without a storage adapter', async () => {
    delete process.env.ATTACHMENTS_ENABLED;
    expect((await upload(uploadRequest(JPEG, 'a.jpg'))).status).toBe(403);
    expect((await list(get('/api/v1/core/attachments'))).status).toBe(403);
    process.env.ATTACHMENTS_ENABLED = 'true';
    delete process.env.CORE_ENABLED;
    expect((await upload(uploadRequest(JPEG, 'a.jpg'))).status).toBe(403);
    process.env.CORE_ENABLED = 'true';
    setAttachmentStorageForTests(null);
    const unavailable = await upload(uploadRequest(JPEG, 'a.jpg'));
    expect(unavailable.status).toBe(503);
    expect(await db.prisma.coreAttachment.count()).toBe(0);
  });

  it('requires an owner session', async () => {
    vi.mocked(requireOwnerSession).mockResolvedValue(null);
    expect((await upload(uploadRequest(JPEG, 'a.jpg'))).status).toBe(401);
  });

  it('stores a photo privately and returns metadata without any storage detail', async () => {
    const body = await uploaded(JPEG, 'Unit 4 front room.jpg');
    expect(body).toMatchObject({
      kind: 'image',
      contentType: 'image/jpeg',
      byteSize: JPEG.length,
      fileName: 'Unit 4 front room.jpg',
      requestId: null,
      origin: 'owner_upload',
      available: true,
    });
    expect(body.attachmentId).toMatch(/^att_[0-9a-f]{32}$/);
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(body)).not.toContain('core/');
    const keys = [...storage.objects.keys()];
    expect(keys).toEqual([`core/${owner.organizationId}/${owner.ownerId}/${body.attachmentId}`]);
    expect(keys[0]).not.toContain('front');
    expect([...storage.objects.values()][0]?.bytes).toEqual(JPEG);
  });

  it('accepts a PDF document and trusts the bytes, not the declared type or name', async () => {
    const pdf = await upload(uploadRequest(PDF, 'lease.pdf', 'application/pdf'));
    expect(pdf.status).toBe(201);
    expect(await pdf.json()).toMatchObject({ kind: 'document', contentType: 'application/pdf' });
    const spoofed = await upload(
      uploadRequest(new TextEncoder().encode('not really a photo'), 'photo.jpg', 'image/jpeg'),
    );
    expect(spoofed.status).toBe(415);
    const mislabeled = await upload(uploadRequest(PNG, 'photo.jpg', 'image/jpeg'));
    expect(await mislabeled.json()).toMatchObject({ contentType: 'image/png' });
  });

  it('refuses empty, oversized, and non-multipart uploads', async () => {
    expect((await upload(uploadRequest(new Uint8Array(0), 'a.jpg'))).status).toBe(400);
    const big = new Uint8Array(ATTACHMENT_MAX_BYTES + 1);
    big.set(JPEG);
    const tooBig = await upload(uploadRequest(big, 'big.jpg'));
    expect(tooBig.status).toBe(413);
    const declared = await upload(
      new Request('http://127.0.0.1:3108/api/v1/core/attachments', {
        method: 'POST',
        headers: {
          'content-length': String(ATTACHMENT_MAX_BYTES * 2),
          'content-type': 'multipart/form-data; boundary=x',
        },
        body: 'x',
      }),
    );
    expect(declared.status).toBe(413);
    const json = await upload(
      new Request('http://127.0.0.1:3108/api/v1/core/attachments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    );
    expect(json.status).toBe(400);
    expect(storage.objects.size).toBe(0);
  });

  it('caps unsent uploads per actor', async () => {
    for (let index = 0; index < UNSENT_ATTACHMENTS_MAX; index += 1) {
      await uploaded();
    }
    const over = await upload(uploadRequest(JPEG, 'one-more.jpg'));
    expect(over.status).toBe(429);
    expect(storage.objects.size).toBe(UNSENT_ATTACHMENTS_MAX);
  });

  it('lists and reads only the signed-in actor attachments', async () => {
    const mine = await uploaded();
    const listed = await (await list(get('/api/v1/core/attachments'))).json();
    expect(listed.items.map((item: { attachmentId: string }) => item.attachmentId)).toEqual([
      mine.attachmentId,
    ]);
    const read = await getOne(
      get(`/api/v1/core/attachments/${mine.attachmentId}`),
      params(mine.attachmentId),
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject(mine);

    for (const someoneElse of [otherActor, otherOrg]) {
      vi.mocked(requireOwnerSession).mockResolvedValue(someoneElse);
      const hidden = await getOne(get('/x'), params(mine.attachmentId));
      expect(hidden.status).toBe(404);
      const empty = await (await list(get('/api/v1/core/attachments'))).json();
      expect(empty.items).toEqual([]);
    }
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    expect((await getOne(get('/x'), params('../etc'))).status).toBe(404);
    expect((await list(get('/api/v1/core/attachments?requestId=bad%20id'))).status).toBe(400);
  });

  it('associates attachments with an ask turn, idempotently, and shows them in the conversation', async () => {
    const first = await uploaded(JPEG, 'kitchen.jpg');
    const second = await uploaded(PDF, 'notes.pdf');
    const body = {
      idempotencyKey: 'ask-attach-0001',
      kind: 'ask',
      message: 'Here are the synthetic photos.',
      attachmentIds: [first.attachmentId, second.attachmentId],
    };
    const created = await turn(postTurn(body));
    expect(created.status).toBe(201);
    const { requestId } = (await created.json()) as { requestId: string };

    const replay = await turn(postTurn(body));
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { requestId: string }).requestId).toBe(requestId);

    const onRequest = await (
      await list(get(`/api/v1/core/attachments?requestId=${requestId}`))
    ).json();
    expect(onRequest.items).toHaveLength(2);
    expect(
      onRequest.items.every((item: { requestId: string }) => item.requestId === requestId),
    ).toBe(true);
    const unsent = await (await list(get('/api/v1/core/attachments'))).json();
    expect(unsent.items).toEqual([]);

    const page = await (
      await conversation(get(`/api/v1/core/conversation?requestId=${requestId}`))
    ).json();
    expect(page.items[0].attachments.map((item: { fileName: string }) => item.fileName)).toEqual([
      'kitchen.jpg',
      'notes.pdf',
    ]);

    const reused = await turn(
      postTurn({ ...body, idempotencyKey: 'ask-attach-0002', message: 'Again.' }),
    );
    expect(reused.status).toBe(409);
    expect(await db.prisma.coreRequest.count()).toBe(1);
  });

  it('validates attachmentIds before any turn is recorded', async () => {
    const mine = await uploaded();
    const report = await turn(
      postTurn({
        idempotencyKey: 'report-attach-1',
        kind: 'report',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
        attachmentIds: [mine.attachmentId],
      }),
    );
    expect(report.status).toBe(400);
    const malformed = await turn(
      postTurn({
        idempotencyKey: 'ask-attach-bad1',
        kind: 'ask',
        message: 'hi',
        attachmentIds: ['x'],
      }),
    );
    expect(malformed.status).toBe(400);
    const duplicate = await turn(
      postTurn({
        idempotencyKey: 'ask-attach-dup1',
        kind: 'ask',
        message: 'hi',
        attachmentIds: [mine.attachmentId, mine.attachmentId],
      }),
    );
    expect(duplicate.status).toBe(400);
    const missing = await turn(
      postTurn({
        idempotencyKey: 'ask-attach-miss',
        kind: 'ask',
        message: 'hi',
        attachmentIds: ['att_' + '0'.repeat(32)],
      }),
    );
    expect(missing.status).toBe(404);
    vi.mocked(requireOwnerSession).mockResolvedValue(otherActor);
    const notMine = await turn(
      postTurn({
        idempotencyKey: 'ask-attach-other',
        kind: 'ask',
        message: 'hi',
        attachmentIds: [mine.attachmentId],
      }),
    );
    expect(notMine.status).toBe(404);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    delete process.env.ATTACHMENTS_ENABLED;
    const off = await turn(
      postTurn({
        idempotencyKey: 'ask-attach-off1',
        kind: 'ask',
        message: 'hi',
        attachmentIds: [mine.attachmentId],
      }),
    );
    expect(off.status).toBe(403);
    expect(await db.prisma.coreRequest.count()).toBe(0);
  });

  it('leaves ask turns and the conversation unchanged when attachments are off', async () => {
    delete process.env.ATTACHMENTS_ENABLED;
    const created = await turn(
      postTurn({ idempotencyKey: 'ask-plain-0001', kind: 'ask', message: 'No files.' }),
    );
    expect(created.status).toBe(201);
    const { requestId } = (await created.json()) as { requestId: string };
    const page = await (
      await conversation(get(`/api/v1/core/conversation?requestId=${requestId}`))
    ).json();
    expect('attachments' in page.items[0]).toBe(false);
  });

  it('records an assistant result as a derived attachment on the same request', async () => {
    const original = await uploaded(JPEG, 'living-room.jpg');
    const created = await turn(
      postTurn({
        idempotencyKey: 'ask-edit-00001',
        kind: 'ask',
        message: 'Brighten this synthetic photo.',
        attachmentIds: [original.attachmentId],
      }),
    );
    const { requestId } = (await created.json()) as { requestId: string };
    const edited = await createAttachment(
      db.prisma as never,
      storage,
      { organizationId: owner.organizationId, actorId: owner.ownerId },
      {
        bytes: PNG,
        fileName: 'living-room-edited.png',
        origin: 'assistant_result',
        requestId,
        derivedFromId: original.attachmentId,
        producer: 'photo-edit',
      },
    );
    expect(edited).toMatchObject({
      origin: 'assistant_result',
      requestId,
      derivedFromAttachmentId: original.attachmentId,
      producer: 'photo-edit',
    });
    const page = await (
      await conversation(get(`/api/v1/core/conversation?requestId=${requestId}`))
    ).json();
    expect(page.items[0].attachments.map((item: { origin: string }) => item.origin)).toEqual([
      'owner_upload',
      'assistant_result',
    ]);
    const actor = { organizationId: owner.organizationId, actorId: owner.ownerId };
    expect(
      await resultAttachmentsForTurn(db.prisma as never, actor, {
        requestId,
        status: 'running',
      }),
    ).toEqual({});
    expect(
      await resultAttachmentsForTurn(db.prisma as never, actor, {
        requestId,
        status: 'completed',
      }),
    ).toMatchObject({ resultAttachments: [{ attachmentId: edited.attachmentId }] });
    expect(
      await resultAttachmentsForTurn(
        db.prisma as never,
        {
          ...actor,
          actorId: otherActor.ownerId,
        },
        { requestId, status: 'completed' },
      ),
    ).toEqual({});
    await expect(
      createAttachment(
        db.prisma as never,
        storage,
        { organizationId: owner.organizationId, actorId: otherActor.ownerId },
        {
          bytes: PNG,
          fileName: 'x.png',
          origin: 'assistant_result',
          derivedFromId: original.attachmentId,
        },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
