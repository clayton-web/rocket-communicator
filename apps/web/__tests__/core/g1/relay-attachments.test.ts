// @vitest-environment node
/**
 * Attachments over the G1 relay, local only: mock webhook transport and the real callback route.
 * Synthetic bytes only; storage is the in-memory adapter. No network.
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
import { setRelayTransportForTests } from '@/lib/core/relay/service';
import type { RelayJobPayload } from '@/lib/core/relay/context';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { POST as upload } from '@/app/api/v1/core/attachments/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import { POST as callback } from '@/app/api/v1/core/relay-callback/route';
import {
  MemoryAttachmentStorage,
  setAttachmentStorageForTests,
} from '@/lib/core/attachments/storage';

const owner = {
  ownerId: 'owner-relay',
  organizationId: 'org_relay_synthetic',
  role: 'owner' as const,
  displayName: 'Owner',
};
const SYNTHETIC_SECRET = 'synthetic-callback-secret-0000000000000001';
const ENV: Record<string, string> = {
  CORE_ENABLED: 'true',
  CORE_G1_UNIFIED: 'true',
  CORE_G1_RELAY: 'true',
  CORE_G1_RELAY_MODE: 'synthetic',
  CORE_G1_RELAY_ORGS: owner.organizationId,
  ATTACHMENTS_ENABLED: 'true',
  ROCKET_RELAY_BOTS: JSON.stringify([
    {
      id: 'research',
      label: 'Rocket Research',
      folders: ['rental-services'],
      urlEnv: 'ROCKET_RELAY_RESEARCH_URL_TEST',
      keyEnv: 'ROCKET_RELAY_RESEARCH_KEY_TEST',
    },
  ]),
  ROCKET_RELAY_RESEARCH_URL_TEST: 'https://mock.invalid/automations/webhook/synthetic-routine',
  ROCKET_RELAY_RESEARCH_KEY_TEST: 'synthetic-webhook-key-000000000001',
  ROCKET_RELAY_CALLBACK_URL: 'https://rocket.invalid/api/v1/core/relay-callback',
  ROCKET_RELAY_CALLBACK_SECRET: SYNTHETIC_SECRET,
};
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 1, 2, 3,
]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 9]);
const PDF = new TextEncoder().encode('%PDF-1.7\n% synthetic draft\n');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('attachments over the G1 relay (local mock webhook and callback)', () => {
  let db: TestDatabase;
  let storage: MemoryAttachmentStorage;
  let calls: RelayJobPayload[];

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    storage = new MemoryAttachmentStorage();
    setAttachmentStorageForTests(storage);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    Object.assign(process.env, ENV);
    calls = [];
    setRelayTransportForTests(async (_url, init) => {
      calls.push(JSON.parse(init.body) as RelayJobPayload);
      return { status: 200, body: JSON.stringify({ success: true, runUuid: 'run-1' }) };
    });
  });

  afterEach(async () => {
    setRelayTransportForTests(null);
    setAttachmentStorageForTests(null);
    for (const k of Object.keys(ENV)) delete process.env[k];
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function uploaded(bytes: Uint8Array, name: string) {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(bytes)], name));
    const res = await upload(
      new Request('http://127.0.0.1/api/v1/core/attachments', { method: 'POST', body: form }),
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { attachmentId: string }).attachmentId;
  }

  async function ask(key: string, message: string, attachmentIds: string[] = []) {
    const res = await turn(
      new Request('http://127.0.0.1/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: key, kind: 'ask', message, attachmentIds }),
      }),
    );
    expect([200, 201]).toContain(res.status);
    return ((await res.json()) as { requestId: string }).requestId;
  }

  async function final(requestId: string, artifacts: unknown[], seq = 2) {
    const res = await callback(
      new Request('http://127.0.0.1/api/v1/core/relay-callback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-rocket-relay-secret': SYNTHETIC_SECRET },
        body: JSON.stringify({
          correlation_id: requestId + '.1',
          event: 'final',
          seq,
          result: { answer: 'Done with the synthetic edit.', artifacts },
        }),
      }),
    );
    return { status: res.status, body: (await res.json()) as { outcome: string } };
  }

  async function page(requestId: string) {
    const res = await conversation(
      new Request('http://127.0.0.1/api/v1/core/conversation?requestId=' + requestId),
    );
    return (await res.json()) as {
      items: Array<{
        status?: string;
        answer?: string | null;
        resultAttachments?: Array<{ attachmentId: string; producer: string | null }>;
      }>;
    };
  }

  it('sends the turn files as inputs and reserves one return slot per photo for a photo edit', async () => {
    const photo = await uploaded(JPEG, 'living-room.jpg');
    const requestId = await ask('relay-att-000001', 'Brighten this photo.', [photo]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.inputs).toEqual([
      {
        attachment_id: photo,
        mime: 'image/jpeg',
        bytes: JPEG.length,
        url: expect.stringMatching(/^local-memory:\/\/attachment\//),
      },
    ]);
    expect(calls[0]!.returns).toHaveLength(1);
    expect(calls[0]!.returns![0]).toMatchObject({ derived_from: photo });
    expect(calls[0]!.returns![0]!.upload_url).toContain('core-pending/');
    const row = await db.prisma.coreAttachment.findUniqueOrThrow({ where: { id: photo } });
    expect(row.requestId).toBe(requestId);
  });

  it('does not reserve slots when the turn is not a photo edit, and omits returns', async () => {
    const photo = await uploaded(JPEG, 'living-room.jpg');
    await ask('relay-att-000002', 'Describe this photo.', [photo]);
    expect(calls[0]!.inputs).toHaveLength(1);
    expect('returns' in calls[0]!).toBe(false);
  });

  it('records a slot return and an inline document before the turn completes', async () => {
    const photo = await uploaded(JPEG, 'living-room.jpg');
    const requestId = await ask('relay-att-000003', 'Brighten this photo.', [photo]);
    const slot = calls[0]!.returns![0]!.attachment_id;
    await storage.put(
      'core-pending/' + owner.organizationId + '/' + owner.ownerId + '/' + slot,
      PNG,
      'image/png',
    );
    const res = await final(requestId, [
      { attachment_id: slot, name: 'edited.png', mime: 'image/png', sha256: sha(PNG) },
      {
        name: 'draft.pdf',
        mime: 'application/pdf',
        content_base64: Buffer.from(PDF).toString('base64'),
        sha256: sha(PDF),
      },
    ]);
    expect(res.body.outcome).toBe('applied');
    const p = await page(requestId);
    const results = p.items[0]?.resultAttachments ?? [];
    expect(results.map((r) => r.attachmentId)).toContain(slot);
    expect(results).toHaveLength(2);
    const edited = await db.prisma.coreAttachment.findUniqueOrThrow({ where: { id: slot } });
    expect(edited).toMatchObject({ origin: 'assistant_result', derivedFromId: photo, requestId });
  });

  it('turns a rejected return into a limitation, not a failed turn', async () => {
    const photo = await uploaded(JPEG, 'living-room.jpg');
    const requestId = await ask('relay-att-000004', 'Brighten this photo.', [photo]);
    const slot = calls[0]!.returns![0]!.attachment_id;
    await storage.put(
      'core-pending/' + owner.organizationId + '/' + owner.ownerId + '/' + slot,
      PNG,
      'image/png',
    );
    const res = await final(requestId, [
      { attachment_id: slot, sha256: 'f'.repeat(64) },
      { attachment_id: 'att_' + '0'.repeat(32) },
    ]);
    expect(res.body.outcome).toBe('applied');
    const p = await page(requestId);
    expect(p.items[0]?.resultAttachments ?? []).toHaveLength(0);
    expect(JSON.stringify(p)).toContain('returned file(s) were not accepted');
  });

  it('leaves the relay payload unchanged when attachments are off', async () => {
    delete process.env.ATTACHMENTS_ENABLED;
    await ask('relay-att-000005', 'Brighten this photo.');
    expect(calls[0]!.inputs).toEqual([]);
    expect('returns' in calls[0]!).toBe(false);
  });

  it('refuses a slot artifact with a malformed id', async () => {
    const requestId = await ask('relay-att-000006', 'Brighten this photo.');
    const res = await final(requestId, [{ attachment_id: 'nope' }]);
    expect(res.status).toBe(400);
  });
});
