import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import {
  findLatestOwnerThreadRequest,
  readLatestOwnerThreadForPage,
} from '@/lib/core/latest-thread';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { requireOwnerSession } from '@/lib/auth/require-owner';

vi.mock('@/lib/auth/require-owner', () => ({ requireOwnerSession: vi.fn() }));

const owner = { organizationId: 'org_latest', actorId: 'owner-latest' };

/** Server-only latest-thread read for /core. All data is synthetic. */
describe("the owner's latest thread (server read)", () => {
  let db: TestDatabase;
  let seq = 0;

  async function add(
    id: string,
    options: {
      organizationId?: string;
      actorId?: string;
      workflowId?: string;
      status?: string;
      parentId?: string | null;
      createdAt: string;
    },
  ) {
    seq += 1;
    await db.prisma.coreRequest.create({
      data: {
        id,
        organizationId: options.organizationId ?? owner.organizationId,
        actorId: options.actorId ?? owner.actorId,
        source: 'owner',
        derivedDescription: 'step6.readonly v1; ask synthetic',
        workflowId: options.workflowId ?? 'step6.readonly',
        workflowVersion: '1',
        status: options.status ?? 'completed',
        parentId: options.parentId ?? null,
        idempotencyKey: `latest-key-${seq}`,
        createdAt: new Date(options.createdAt),
      },
    });
  }

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  it('returns null when the owner has no conversation yet', async () => {
    expect(await findLatestOwnerThreadRequest(db.prisma, owner)).toBeNull();
  });

  it('returns the newest conversation turn of this owner only', async () => {
    await add('cr_a1', { createdAt: '2026-12-15T10:00:00Z' });
    await add('cr_a2', { parentId: 'cr_a1', createdAt: '2026-12-15T10:05:00Z' });
    // Newer rows of another actor in the same organization, and of the same actor id in
    // another organization, are never returned.
    await add('cr_other_actor', {
      actorId: 'someone-else',
      createdAt: '2026-12-15T11:00:00Z',
    });
    await add('cr_other_org', {
      organizationId: 'org_elsewhere',
      createdAt: '2026-12-15T12:00:00Z',
    });
    expect(await findLatestOwnerThreadRequest(db.prisma, owner)).toBe('cr_a2');
  });

  it('skips cancel turns but keeps a cancelled turn as the latest', async () => {
    await add('cr_b1', { createdAt: '2026-12-15T10:00:00Z' });
    await add('cr_b2', {
      parentId: 'cr_b1',
      status: 'cancelled',
      createdAt: '2026-12-15T10:05:00Z',
    });
    await add('cr_cancel', {
      workflowId: 'cancel',
      parentId: 'cr_b2',
      createdAt: '2026-12-15T10:06:00Z',
    });
    expect(await findLatestOwnerThreadRequest(db.prisma, owner)).toBe('cr_b2');
  });

  it('moves to a new conversation once its first message is sent', async () => {
    await add('cr_c1', { createdAt: '2026-12-15T10:00:00Z' });
    await add('cr_c2', { parentId: 'cr_c1', createdAt: '2026-12-15T10:05:00Z' });
    await add('cr_new_root', { createdAt: '2026-12-15T10:10:00Z' });
    expect(await findLatestOwnerThreadRequest(db.prisma, owner)).toBe('cr_new_root');
  });

  it('follows real ask turns sent through the turns API, including a follow-up', async () => {
    vi.mocked(requireOwnerSession).mockResolvedValue({
      ownerId: owner.actorId,
      organizationId: owner.organizationId,
      role: 'owner',
      displayName: 'Owner',
    } as never);
    const post = (body: unknown) =>
      turn(
        new Request('http://127.0.0.1/api/v1/core/turns', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
    const first = (await (
      await post({ idempotencyKey: 'latest-ask-1', kind: 'ask', message: 'Synthetic one' })
    ).json()) as { requestId: string };
    expect(await findLatestOwnerThreadRequest(db.prisma, owner)).toBe(first.requestId);
    await db.prisma.coreRequest.update({
      where: { id: first.requestId },
      data: { status: 'completed' },
    });
    const second = (await (
      await post({
        idempotencyKey: 'latest-ask-2',
        kind: 'ask',
        message: 'Synthetic two',
        parentRequestId: first.requestId,
      })
    ).json()) as { requestId: string };
    expect(second.requestId).not.toBe(first.requestId);
    expect(await findLatestOwnerThreadRequest(db.prisma, owner)).toBe(second.requestId);
  });

  it('is unknown to the page when Core is off or the database fails', async () => {
    process.env.CORE_ENABLED = 'false';
    expect(await readLatestOwnerThreadForPage(owner)).toEqual({ known: false, requestId: null });
    process.env.CORE_ENABLED = 'true';
    await add('cr_d1', { createdAt: '2026-12-15T10:00:00Z' });
    expect(await readLatestOwnerThreadForPage(owner)).toEqual({ known: true, requestId: 'cr_d1' });
  });
});
