// @vitest-environment node
/**
 * Core attachments, second slice: Supabase Storage adapter (mocked fetch), signed links,
 * delete, and retention. Synthetic bytes only; nothing reaches a real Supabase project.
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
import { POST as upload } from '@/app/api/v1/core/attachments/route';
import {
  GET as getOne,
  DELETE as deleteOne,
} from '@/app/api/v1/core/attachments/[attachmentId]/route';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import {
  MemoryAttachmentStorage,
  SupabaseAttachmentStorage,
  getAttachmentStorage,
  setAttachmentStorageForTests,
} from '@/lib/core/attachments/storage';
import {
  createAttachment,
  isCapabilityName,
  markExpiredAttachments,
  removeRetiredAttachmentObjects,
} from '@/lib/core/attachments/service';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_att_2',
  role: 'owner' as const,
  displayName: 'Owner',
};
const otherActor = { ...owner, ownerId: 'owner-2' };
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const KEY = 'core/org_att_2/owner-1/att_00000000000000000000000000000001';
const DAY = 86_400_000;

describe('Supabase Storage adapter (mocked fetch)', () => {
  function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      return handler(url, init ?? {});
    }) as unknown as typeof fetch;
    return { impl, calls };
  }

  it('uploads without upsert, with the server key only in request headers', async () => {
    const { impl, calls } = fakeFetch(() => new Response('{}', { status: 200 }));
    const storage = new SupabaseAttachmentStorage({
      url: 'https://project.example.invalid/',
      serviceKey: 'test-server-key',
      bucket: 'core-attachments',
      fetch: impl,
    });
    await storage.put(KEY, JPEG, 'image/jpeg');
    expect(calls[0]?.url).toBe(
      `https://project.example.invalid/storage/v1/object/core-attachments/${KEY}`,
    );
    expect(calls[0]?.init.method).toBe('POST');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers['x-upsert']).toBe('false');
    expect(headers.apikey).toBe('test-server-key');
    expect(headers.authorization).toBeUndefined();
    expect(headers['content-type']).toBe('image/jpeg');
  });

  it('sends a modern secret key on apikey only for every storage operation', async () => {
    const pending = 'core-pending/org_att_2/owner-1/att_00000000000000000000000000000001';
    const { impl, calls } = fakeFetch((url) => {
      if (url.includes('/object/upload/sign/')) {
        return Response.json({
          url: `/object/upload/sign/core-attachments/${pending}?token=synthetic-upload`,
        });
      }
      if (url.includes('/object/sign/')) {
        return Response.json({
          signedURL: `/object/sign/core-attachments/${KEY}?token=synthetic-token`,
        });
      }
      if (url.endsWith(`/storage/v1/object/core-attachments/${KEY}`)) {
        return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      return new Response('{}', { status: 200 });
    });
    const storage = new SupabaseAttachmentStorage({
      url: 'https://project.example.invalid',
      serviceKey: 'sb_secret_test',
      bucket: 'core-attachments',
      fetch: impl,
    });

    await storage.put(KEY, JPEG, 'image/jpeg');
    await storage.get(KEY);
    await storage.remove([KEY]);
    await storage.signedUploadUrl(pending);
    await storage.signedDownloadUrl(KEY, 300);

    expect(calls).toHaveLength(5);
    const expectedExtra: Array<Record<string, string>> = [
      { 'content-type': 'image/jpeg', 'x-upsert': 'false' },
      {},
      { 'content-type': 'application/json' },
      { 'content-type': 'application/json' },
      { 'content-type': 'application/json' },
    ];
    for (const [index, call] of calls.entries()) {
      const headers = call.init.headers as Record<string, string>;
      expect(headers.apikey).toBe('sb_secret_test');
      expect(headers.authorization).toBeUndefined();
      expect(Object.keys(headers).sort()).toEqual(
        ['apikey', ...Object.keys(expectedExtra[index] ?? {})].sort(),
      );
      expect(headers).toMatchObject(expectedExtra[index] ?? {});
    }
  });

  it('reads bytes, treats missing objects as null, and removes by prefix list', async () => {
    let status = 200;
    const { impl, calls } = fakeFetch((url, init) => {
      if (init.method === 'DELETE') return new Response('[]', { status: 200 });
      if (status !== 200) return new Response('{}', { status });
      return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });
    const storage = new SupabaseAttachmentStorage({
      url: 'https://project.example.invalid',
      serviceKey: 'k',
      bucket: 'core-attachments',
      fetch: impl,
    });
    expect((await storage.get(KEY))?.bytes).toEqual(JPEG);
    status = 400;
    expect(await storage.get(KEY)).toBeNull();
    await storage.remove([KEY]);
    const del = calls.at(-1);
    expect(del?.url).toBe('https://project.example.invalid/storage/v1/object/core-attachments');
    expect(JSON.parse(String(del?.init.body))).toEqual({ prefixes: [KEY] });
    await storage.remove([]);
    expect(calls).toHaveLength(3);
  });

  it('mints a short-lived signed link and rejects unexpected responses', async () => {
    const now = new Date('2026-12-15T20:00:00.000Z');
    let ok = true;
    const { impl, calls } = fakeFetch(() =>
      ok
        ? Response.json({
            signedURL: `/object/sign/core-attachments/${KEY}?token=synthetic-token`,
          })
        : Response.json({ signedURL: 'https://elsewhere.example/' }),
    );
    const storage = new SupabaseAttachmentStorage({
      url: 'https://project.example.invalid',
      serviceKey: 'k',
      bucket: 'core-attachments',
      fetch: impl,
    });
    const signed = await storage.signedDownloadUrl(KEY, 300, now);
    expect(signed.url).toBe(
      `https://project.example.invalid/storage/v1/object/sign/core-attachments/${KEY}?token=synthetic-token`,
    );
    expect(signed.expiresAt.toISOString()).toBe('2026-12-15T20:05:00.000Z');
    expect(calls[0]?.url).toBe(
      `https://project.example.invalid/storage/v1/object/sign/core-attachments/${KEY}`,
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ expiresIn: 300 });
    ok = false;
    await expect(storage.signedDownloadUrl(KEY, 300)).rejects.toThrow(/sign/);
  });

  it('refuses keys that are not opaque attachment keys', async () => {
    const { impl, calls } = fakeFetch(() => new Response('{}', { status: 200 }));
    const storage = new SupabaseAttachmentStorage({
      url: 'https://project.example.invalid',
      serviceKey: 'k',
      bucket: 'core-attachments',
      fetch: impl,
    });
    await expect(storage.get('../../secret')).rejects.toThrow('storage key');
    await expect(storage.put('core/a/b/photo.jpg', JPEG, 'image/jpeg')).rejects.toThrow();
    expect(calls).toHaveLength(0);
    expect(
      () => new SupabaseAttachmentStorage({ url: 'x', serviceKey: 'k', bucket: '../b' }),
    ).toThrow();
  });

  it('uses the Supabase adapter only when selected and fully configured', () => {
    const saved = { ...process.env };
    try {
      setAttachmentStorageForTests(null);
      process.env.ATTACHMENTS_STORAGE = 'supabase';
      delete process.env.ATTACHMENTS_STORAGE_SERVICE_KEY;
      process.env.ATTACHMENTS_STORAGE_BUCKET = 'core-attachments';
      expect(getAttachmentStorage()).toBeNull();
      process.env.ATTACHMENTS_STORAGE_SERVICE_KEY = 'test-server-key';
      expect(getAttachmentStorage()).toBeInstanceOf(SupabaseAttachmentStorage);
      delete process.env.ATTACHMENTS_STORAGE;
      expect(getAttachmentStorage()).toBeNull();
    } finally {
      for (const name of [
        'ATTACHMENTS_STORAGE',
        'ATTACHMENTS_STORAGE_SERVICE_KEY',
        'ATTACHMENTS_STORAGE_BUCKET',
      ]) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  });
});

describe('signed links, delete, retention', () => {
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

  const actor = { organizationId: owner.organizationId, actorId: owner.ownerId };
  const params = (attachmentId: string) => ({ params: Promise.resolve({ attachmentId }) });
  const req = (path: string, method = 'GET') =>
    new Request(`http://127.0.0.1:3108${path}`, { method });

  async function uploaded() {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(JPEG)], 'synthetic.jpg', { type: 'image/jpeg' }));
    const response = await upload(
      new Request('http://127.0.0.1:3108/api/v1/core/attachments', { method: 'POST', body: form }),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { attachmentId: string }).attachmentId;
  }

  async function askWith(key: string, ids: string[]) {
    const response = await turn(
      new Request('http://127.0.0.1:3108/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: key,
          kind: 'ask',
          message: 'Synthetic.',
          attachmentIds: ids,
        }),
      }),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { requestId: string }).requestId;
  }

  async function hold(requestId: string) {
    await db.prisma.$executeRawUnsafe(
      `SELECT "core_place_retention_hold"($1::varchar, $2::varchar, 'legal'::varchar, 'test'::varchar)`,
      owner.organizationId,
      requestId,
    );
  }

  it('returns a short-lived signed link only to the owner and only while available', async () => {
    const id = await uploaded();
    const read = await getOne(req(`/api/v1/core/attachments/${id}`), params(id));
    expect(read.status).toBe(200);
    expect(read.headers.get('cache-control')).toBe('no-store');
    const body = (await read.json()) as { downloadUrl: string; downloadUrlExpiresAt: string };
    expect(body.downloadUrl).toMatch(/^local-memory:\/\/attachment\/[0-9a-f]{48}$/);
    expect(Date.parse(body.downloadUrlExpiresAt) - Date.now()).toBeLessThanOrEqual(300_000);
    expect(JSON.stringify(body)).not.toContain('core/org');
    vi.mocked(requireOwnerSession).mockResolvedValue(otherActor);
    expect((await getOne(req('/x'), params(id))).status).toBe(404);
  });

  it('deletes the stored object, keeps metadata unavailable, and is idempotent', async () => {
    const id = await uploaded();
    expect(storage.objects.size).toBe(1);
    const deleted = await deleteOne(req('/x', 'DELETE'), params(id));
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toMatchObject({ attachmentId: id, available: false });
    expect(storage.objects.size).toBe(0);
    const row = await db.prisma.coreAttachment.findUniqueOrThrow({ where: { id } });
    expect(row.removedAt).not.toBeNull();
    expect(row.objectRemovedAt).not.toBeNull();
    expect((await deleteOne(req('/x', 'DELETE'), params(id))).status).toBe(200);
    const read = (await (await getOne(req('/x'), params(id))).json()) as {
      downloadUrl: string | null;
    };
    expect(read.downloadUrl).toBeNull();
    const sent = await turn(
      new Request('http://127.0.0.1:3108/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: 'ask-deleted-0001',
          kind: 'ask',
          message: 'x',
          attachmentIds: [id],
        }),
      }),
    );
    expect(sent.status).toBe(409);
  });

  it('lets only the owning actor delete, and refuses while the request is on hold', async () => {
    const id = await uploaded();
    vi.mocked(requireOwnerSession).mockResolvedValue(otherActor);
    expect((await deleteOne(req('/x', 'DELETE'), params(id))).status).toBe(404);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    const requestId = await askWith('ask-hold-000001', [id]);
    await hold(requestId);
    const refused = await deleteOne(req('/x', 'DELETE'), params(id));
    expect(refused.status).toBe(409);
    expect(storage.objects.size).toBe(1);
  });

  it('purges expired sent attachments and unsent uploads, keeping held ones', async () => {
    const old = await uploaded();
    const held = await uploaded();
    const recent = await uploaded();
    const unsentOld = await uploaded();
    const unsentNew = await uploaded();
    const oldRequest = await askWith('ask-old-0000001', [old]);
    const heldRequest = await askWith('ask-held-000001', [held]);
    await askWith('ask-recent-00001', [recent]);
    const now = Date.now();
    for (const id of [oldRequest, heldRequest]) {
      await db.prisma.coreRequest.update({
        where: { id },
        data: { createdAt: new Date(now - 91 * DAY) },
      });
    }
    await db.prisma.coreAttachment.update({
      where: { id: unsentOld },
      data: { createdAt: new Date(now - 25 * 3_600_000) },
    });
    await hold(heldRequest);

    expect(await markExpiredAttachments(db.prisma as never, owner.organizationId, 'test')).toBe(2);
    const purged = async (id: string) =>
      (await db.prisma.coreAttachment.findUniqueOrThrow({ where: { id } })).purgedAt !== null;
    expect(await purged(old)).toBe(true);
    expect(await purged(unsentOld)).toBe(true);
    expect(await purged(held)).toBe(false);
    expect(await purged(recent)).toBe(false);
    expect(await purged(unsentNew)).toBe(false);
    expect(await markExpiredAttachments(db.prisma as never, owner.organizationId, 'test')).toBe(0);

    // Phase 1 ends access before any object is removed.
    const read = (await (await getOne(req('/x'), params(old))).json()) as {
      available: boolean;
      downloadUrl: string | null;
    };
    expect(read).toMatchObject({ available: false, downloadUrl: null });
    expect(storage.objects.size).toBe(5);

    expect(
      await removeRetiredAttachmentObjects(db.prisma as never, storage, owner.organizationId),
    ).toEqual({
      removed: 2,
      failed: 0,
    });
    expect(storage.objects.size).toBe(3);
    expect(
      await removeRetiredAttachmentObjects(db.prisma as never, storage, owner.organizationId),
    ).toEqual({
      removed: 0,
      failed: 0,
    });
    const audit = await db.prisma.coreAuditEvent.findMany({
      where: { organizationId: owner.organizationId, action: 'attachments_purged' },
    });
    expect(audit).toHaveLength(2);
  });

  it('leaves an object pending when storage removal fails, and retries later', async () => {
    const id = await uploaded();
    await db.prisma.coreAttachment.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await markExpiredAttachments(db.prisma as never, owner.organizationId, 'test');
    const failing = {
      ...storage,
      put: storage.put.bind(storage),
      get: storage.get.bind(storage),
      signedDownloadUrl: storage.signedDownloadUrl.bind(storage),
      remove: async () => {
        throw new Error('storage down');
      },
    };
    expect(
      await removeRetiredAttachmentObjects(
        db.prisma as never,
        failing as never,
        owner.organizationId,
      ),
    ).toEqual({
      removed: 0,
      failed: 1,
    });
    expect(
      await removeRetiredAttachmentObjects(db.prisma as never, storage, owner.organizationId),
    ).toEqual({
      removed: 1,
      failed: 0,
    });
  });

  it('accepts a capability name as producer and refuses anything else', async () => {
    expect(isCapabilityName('photo-edit')).toBe(true);
    expect(isCapabilityName('Relay:job 1')).toBe(false);
    const original = await uploaded();
    const requestId = await askWith('ask-producer-001', [original]);
    const edited = await createAttachment(db.prisma as never, storage, actor, {
      bytes: PNG,
      fileName: 'edited.png',
      origin: 'assistant_result',
      requestId,
      derivedFromId: original,
      producer: 'photo-edit',
    });
    expect(edited).toMatchObject({ producer: 'photo-edit', origin: 'assistant_result' });
    await expect(
      createAttachment(db.prisma as never, storage, actor, {
        bytes: PNG,
        fileName: 'edited.png',
        origin: 'assistant_result',
        requestId,
        producer: 'Relay job 1',
      }),
    ).rejects.toMatchObject({ code: 'PRODUCER' });
    const page = (await (
      await conversation(req(`/api/v1/core/conversation?requestId=${requestId}`))
    ).json()) as {
      items: Array<{ attachments: unknown[]; resultAttachments: Array<{ attachmentId: string }> }>;
    };
    expect(page.items[0]?.attachments).toHaveLength(2);
    expect(page.items[0]?.resultAttachments.map((a) => a.attachmentId)).toEqual([
      edited.attachmentId,
    ]);
  });
});
