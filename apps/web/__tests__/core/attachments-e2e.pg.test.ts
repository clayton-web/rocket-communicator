// @vitest-environment node
/**
 * Local synthetic end-to-end check of Core attachments on a real local PostgreSQL with every
 * migration applied, through the route handlers, with the prepared phone output from the
 * Android preparer test. Skipped unless ATT_E2E_DATABASE_URL is a loopback database.
 * Synthetic data only; storage is the in-memory adapter (no hosted storage).
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createPrismaClient, type DbClient } from '@aicaa/db';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as upload, GET as list } from '@/app/api/v1/core/attachments/route';
import {
  GET as getOne,
  DELETE as deleteOne,
} from '@/app/api/v1/core/attachments/[attachmentId]/route';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import {
  MemoryAttachmentStorage,
  setAttachmentStorageForTests,
} from '@/lib/core/attachments/storage';
import {
  completeRelayReturn,
  expireRelayReturns,
  recordInlineRelayReturn,
  relayOutboundFiles,
  reserveRelayReturn,
} from '@/lib/core/attachments/relay';
import {
  markExpiredAttachments,
  removeRetiredAttachmentObjects,
} from '@/lib/core/attachments/service';

const RAW = process.env.ATT_E2E_DATABASE_URL;
if (RAW && !['127.0.0.1', 'localhost'].includes(new URL(RAW).hostname)) {
  throw new Error('ATT_E2E_DATABASE_URL must be loopback.');
}
const FIX = process.env.ATT_FIXTURES_DIR ?? '/workspace/rocket-5.0/att-e2e/fixtures';
const OUT = path.join(FIX, 'out');
const log: string[] = [];
const note = (s: string) => {
  log.push(s);
  console.log('E2E ' + s);
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const run = randomUUID().slice(0, 8);
const owner = {
  ownerId: 'owner-e2e',
  organizationId: 'org_e2e_' + run,
  role: 'owner' as const,
  displayName: 'Owner',
};
const actor = { organizationId: owner.organizationId, actorId: owner.ownerId };
const DAY = 86_400_000;

function up(bytes: Uint8Array, name: string, type: string) {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], name, { type }));
  return upload(
    new Request('http://127.0.0.1/api/v1/core/attachments', { method: 'POST', body: form }),
  );
}
const params = (attachmentId: string) => ({ params: Promise.resolve({ attachmentId }) });
const getReq = (p: string) => new Request('http://127.0.0.1' + p);

describe.skipIf(!RAW)('attachments synthetic end to end on local PostgreSQL', () => {
  let prisma: DbClient;
  let storage: MemoryAttachmentStorage;
  const client = () => prisma as never;

  beforeAll(async () => {
    prisma = createPrismaClient(RAW);
    setDbForTests(prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    storage = new MemoryAttachmentStorage();
    setAttachmentStorageForTests(storage);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    process.env.ATTACHMENTS_ENABLED = 'true';
    mkdirSync(OUT, { recursive: true });
  });

  afterAll(async () => {
    writeFileSync(path.join(OUT, 'e2e-log.txt'), log.join('\n') + '\n');
    delete process.env.CORE_ENABLED;
    delete process.env.ATTACHMENTS_ENABLED;
    setAttachmentStorageForTests(null);
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await prisma.$disconnect();
  });

  const ids: Record<string, string> = {};

  it('1. uploads the phone-prepared photo and a PDF', async () => {
    const photo = new Uint8Array(readFileSync(path.join(OUT, 'phone-prepared.jpg')));
    const pdf = new Uint8Array(readFileSync(path.join(FIX, 'synthetic-note.pdf')));
    const a = await up(photo, 'phone-4000x3000-orient6-gps.jpg', 'image/jpeg');
    expect(a.status).toBe(201);
    const aj = (await a.json()) as { attachmentId: string; byteSize: number; sha256: string };
    expect(aj.byteSize).toBe(photo.length);
    expect(aj.sha256).toBe(sha(photo));
    ids.photo = aj.attachmentId;
    const b = await up(pdf, 'synthetic-note.pdf', 'application/pdf');
    expect(b.status).toBe(201);
    ids.pdf = ((await b.json()) as { attachmentId: string }).attachmentId;
    note(
      'upload photo ' +
        photo.length +
        ' bytes sha256 ok; pdf ' +
        pdf.length +
        ' bytes; objects=' +
        storage.objects.size,
    );
  });

  it('2. rejects oversize, wrong type, empty, and too many', async () => {
    const big = new Uint8Array(4 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff, 0xe0]);
    const r1 = await up(big, 'big.jpg', 'image/jpeg');
    expect(r1.status).toBe(413);
    const rawPhone = new Uint8Array(
      readFileSync(path.join(FIX, 'phone-4000x3000-orient6-gps.jpg')),
    );
    const r1b = await up(rawPhone, 'raw.jpg', 'image/jpeg');
    expect(r1b.status).toBe(413);
    const gif = new TextEncoder().encode('GIF89a synthetic');
    const r2 = await up(gif, 'anim.gif', 'image/gif');
    expect(r2.status).toBe(415);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const r3 = await up(svg, 'photo.jpg', 'image/jpeg');
    expect(r3.status).toBe(415);
    const r4 = await up(new Uint8Array(0), 'empty.pdf', 'application/pdf');
    expect(r4.status).toBe(400);
    note(
      'rejections: 4MB+1 -> ' +
        r1.status +
        '; raw 8.7MB phone photo -> ' +
        r1b.status +
        '; GIF -> ' +
        r2.status +
        '; SVG named .jpg -> ' +
        r3.status +
        '; empty -> ' +
        r4.status,
    );
    const unsent = (await (await list(getReq('/api/v1/core/attachments'))).json()) as {
      items: unknown[];
    };
    expect(unsent.items).toHaveLength(2);
  });

  it('3. attaches both files to an ask turn and shows them in the conversation', async () => {
    const body = {
      idempotencyKey: 'e2e-ask-' + run,
      kind: 'ask',
      message: 'Here are a synthetic photo and a synthetic note.',
      attachmentIds: [ids.photo, ids.pdf],
    };
    const sent = await turn(
      new Request('http://127.0.0.1/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    expect(sent.status).toBe(201);
    ids.request = ((await sent.json()) as { requestId: string }).requestId;
    const page = (await (
      await conversation(getReq('/api/v1/core/conversation?requestId=' + ids.request))
    ).json()) as { items: Array<{ attachments?: Array<{ attachmentId: string }> }> };
    expect(page.items[0]?.attachments?.map((a) => a.attachmentId).sort()).toEqual(
      [ids.photo, ids.pdf].sort(),
    );
    const again = await turn(
      new Request('http://127.0.0.1/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, idempotencyKey: 'e2e-ask2-' + run }),
      }),
    );
    expect(again.status).toBe(409);
    const detail = (await (await getOne(getReq('/x'), params(ids.photo!))).json()) as {
      downloadUrl: string | null;
      available: boolean;
    };
    expect(detail.available).toBe(true);
    expect(detail.downloadUrl).toMatch(/^local-memory:\/\/attachment\//);
    note('turn ' + ids.request + ' has 2 attachments; reuse of a sent attachment -> 409');
  });

  it('4. gives a bot the turn files as signed links with sha256 (#82 inputs shape)', async () => {
    const files = await relayOutboundFiles(client(), storage, actor, ids.request!);
    expect(files).toHaveLength(2);
    // #82 RelayInputRef: attachmentId, mime, bytes, url.
    const inputs = files.map((f) => ({
      attachment_id: f.attachmentId,
      mime: f.contentType,
      bytes: f.byteSize,
      url: f.url,
    }));
    for (const f of files) {
      const row = await prisma.coreAttachment.findUniqueOrThrow({ where: { id: f.attachmentId } });
      const stored = await storage.get(row.storageKey);
      expect(sha(stored!.bytes)).toBe(f.sha256);
    }
    writeFileSync(path.join(OUT, 'relay-inputs.json'), JSON.stringify(inputs, null, 2));
    note('bot receives inputs: ' + JSON.stringify(inputs.map((i) => [i.mime, i.bytes])));
  });

  it('5. accepts a bot return: uploaded edited photo and inline generated PDF', async () => {
    const edited = new Uint8Array(readFileSync(path.join(OUT, 'small-prepared.jpg')));
    const slot = await reserveRelayReturn(client(), storage, actor, {
      requestId: ids.request!,
      producer: 'photo-edit:run-e2e',
      derivedFromId: ids.photo,
      fileName: 'phone-edited.jpg',
    });
    await storage.put(
      'core-pending/' + owner.organizationId + '/' + owner.ownerId + '/' + slot.attachmentId,
      edited,
      'image/jpeg',
    );
    const done = await completeRelayReturn(client(), storage, actor, {
      attachmentId: slot.attachmentId,
      sha256: sha(edited),
    });
    expect(done).toMatchObject({ origin: 'assistant_result', available: true });
    ids.edited = done.attachmentId;
    const doc = await recordInlineRelayReturn(client(), storage, actor, {
      requestId: ids.request!,
      producer: 'ad-draft:run-e2e',
      bytes: new TextEncoder().encode('%PDF-1.7\n% synthetic generated draft\n'),
      fileName: 'draft-ad.pdf',
    });
    ids.doc = doc.attachmentId;
    const page = (await (
      await conversation(getReq('/api/v1/core/conversation?requestId=' + ids.request))
    ).json()) as {
      items: Array<{
        attachments?: Array<{ attachmentId: string }>;
        resultAttachments?: Array<{ attachmentId: string }>;
      }>;
    };
    expect(page.items[0]?.resultAttachments?.map((a) => a.attachmentId).sort()).toEqual(
      [ids.edited, ids.doc].sort(),
    );
    expect(page.items[0]?.attachments).toHaveLength(4);
    const bad = await reserveRelayReturn(client(), storage, actor, {
      requestId: ids.request!,
      producer: 'photo-edit',
    });
    await storage.put(
      'core-pending/' + owner.organizationId + '/' + owner.ownerId + '/' + bad.attachmentId,
      new TextEncoder().encode('<svg/>'),
      'image/svg+xml',
    );
    await expect(
      completeRelayReturn(client(), storage, actor, { attachmentId: bad.attachmentId }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
    note('bot returned edited photo (slot) and draft PDF (inline); SVG return discarded');
  });

  it('6. owner delete removes the object and keeps metadata unavailable', async () => {
    const res = await deleteOne(
      new Request('http://127.0.0.1/x', { method: 'DELETE' }),
      params(ids.pdf!),
    );
    expect([200, 204]).toContain(res.status);
    const again = await deleteOne(
      new Request('http://127.0.0.1/x', { method: 'DELETE' }),
      params(ids.pdf!),
    );
    expect([200, 204]).toContain(again.status);
    const row = await prisma.coreAttachment.findUniqueOrThrow({ where: { id: ids.pdf! } });
    expect(row.removedAt).not.toBeNull();
    expect(storage.objects.has(row.storageKey)).toBe(false);
    note('owner delete -> ' + res.status + ', repeat -> ' + again.status + '; object removed');
  });

  it('7. retention purges expired files, keeps held ones, and removes objects', async () => {
    // Unsent upload older than 24 h.
    const stale = await up(
      new Uint8Array(readFileSync(path.join(OUT, 'small-prepared.jpg'))),
      'stale.jpg',
      'image/jpeg',
    );
    const staleId = ((await stale.json()) as { attachmentId: string }).attachmentId;
    await prisma.coreAttachment.update({
      where: { id: staleId },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    // A second, held conversation aged past 90 days.
    const h = await up(
      new Uint8Array(readFileSync(path.join(OUT, 'small-prepared.jpg'))),
      'held.jpg',
      'image/jpeg',
    );
    const heldId = ((await h.json()) as { attachmentId: string }).attachmentId;
    const sent = await turn(
      new Request('http://127.0.0.1/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: 'e2e-held-' + run,
          kind: 'ask',
          message: 'Held synthetic turn.',
          attachmentIds: [heldId],
        }),
      }),
    );
    const heldReq = ((await sent.json()) as { requestId: string }).requestId;
    const old = new Date(Date.now() - 91 * DAY);
    await prisma.coreRequest.updateMany({
      where: { id: { in: [ids.request!, heldReq] } },
      data: { createdAt: old },
    });
    await prisma.coreRetentionHold.create({
      data: {
        organizationId: owner.organizationId,
        requestId: heldReq,
        reason: 'legal',
        placedBy: 'owner-e2e',
        placedAt: new Date(),
      },
    });
    const marked = await markExpiredAttachments(client(), owner.organizationId, 'e2e');
    const purged = async (id: string) =>
      (await prisma.coreAttachment.findUniqueOrThrow({ where: { id } })).purgedAt !== null;
    expect(await purged(staleId)).toBe(true);
    expect(await purged(ids.photo!)).toBe(true);
    expect(await purged(ids.edited!)).toBe(true);
    expect(await purged(ids.doc!)).toBe(true);
    expect(await purged(heldId)).toBe(false);
    const before = storage.objects.size;
    const phase2 = await removeRetiredAttachmentObjects(client(), storage, owner.organizationId);
    const expired = await expireRelayReturns(client(), storage, owner.organizationId);
    const read = (await (await getOne(getReq('/x'), params(ids.photo!))).json()) as {
      available: boolean;
      downloadUrl: string | null;
    };
    expect(read).toMatchObject({ available: false, downloadUrl: null });
    const heldRow = await prisma.coreAttachment.findUniqueOrThrow({ where: { id: heldId } });
    expect(storage.objects.has(heldRow.storageKey)).toBe(true);
    note(
      'retention: marked ' +
        marked +
        '; objects before ' +
        before +
        ', phase 2 ' +
        JSON.stringify(phase2) +
        ', expired slots ' +
        expired +
        '; held attachment kept; purged photo reads unavailable',
    );
    expect(existsSync(OUT)).toBe(true);
  });
});
