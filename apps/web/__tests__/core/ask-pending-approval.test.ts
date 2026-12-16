import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as state } from '@/app/api/v1/core/state/route';

vi.mock('@/lib/auth/require-owner', () => ({ requireOwnerSession: vi.fn() }));

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_ask_approval',
  role: 'owner' as const,
  displayName: 'Owner',
};

/**
 * Found in the real-backend local run of the web /core chat: an ask turn waiting for the
 * owner returned no pendingApproval, so no client could show or reject it inline.
 */
describe('ask turn waiting for approval', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  it('returns the pending approval on the state read, and omits it once decided', async () => {
    const sent = await turn(
      new Request('http://127.0.0.1/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: 'ask-approval-1',
          kind: 'ask',
          message: 'Publish it',
        }),
      }),
    );
    const { requestId } = (await sent.json()) as { requestId: string };
    const execution = await db.prisma.coreExecution.findFirstOrThrow({ where: { requestId } });
    await db.prisma.coreRequest.update({
      where: { id: requestId },
      data: { status: 'awaiting_approval' },
    });
    await db.prisma.coreExecution.update({
      where: { id: execution.id },
      data: { status: 'awaiting_approval' },
    });
    await db.prisma.coreApproval.create({
      data: {
        id: 'ap_ask_1',
        organizationId: owner.organizationId,
        requestId,
        executionId: execution.id,
        stepIndex: 0,
        actorId: owner.ownerId,
        actionHash: 'a'.repeat(64),
        permissionsHash: 'b'.repeat(64),
        actionType: 'click',
        targetOrigin: 'https://example.invalid',
        targetPath: '/post',
        payloadHash: 'c'.repeat(64),
        summary: 'Post the synthetic ad.',
        decision: 'pending',
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    const read = await state(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${requestId}`),
    );
    expect(read.status).toBe(200);
    const body = (await read.json()) as {
      status: string;
      pendingApproval?: { approvalId: string };
    };
    expect(body.status).toBe('awaiting_approval');
    expect(body.pendingApproval?.approvalId).toBe('ap_ask_1');

    await db.prisma.coreApproval.update({
      where: { id: 'ap_ask_1' },
      data: { decision: 'rejected' },
    });
    await db.prisma.coreRequest.update({ where: { id: requestId }, data: { status: 'cancelled' } });
    const after = await state(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${requestId}`),
    );
    expect(((await after.json()) as { pendingApproval?: unknown }).pendingApproval).toBeUndefined();
  });
});
