// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { listOwnerConversations } from '@/lib/core/conversations';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversations } from '@/app/api/v1/core/conversations/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import { requireOwnerSession } from '@/lib/auth/require-owner';

vi.mock('@/lib/auth/require-owner', () => ({ requireOwnerSession: vi.fn() }));

const owner = {
  ownerId: 'owner-conversations',
  organizationId: 'org_conversations',
  role: 'owner' as const,
  displayName: 'Owner',
};

function post(body: unknown): Request {
  return new Request('http://127.0.0.1/api/v1/core/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function get(path: string): Request {
  return new Request(`http://127.0.0.1${path}`);
}

describe('owner conversation list', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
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

  async function ask(key: string, message: string, parentRequestId?: string) {
    const response = await turn(
      post({ idempotencyKey: key, kind: 'ask', message, parentRequestId }),
    );
    expect(response.status).toBe(201);
    return (await response.json()) as { requestId: string };
  }

  it('lists each thread once, newest first, with the owner preview', async () => {
    const first = await ask('conv-list-1', 'Lease for unit 4');
    await db.prisma.coreRequest.update({
      where: { id: first.requestId },
      data: { status: 'completed' },
    });
    const follow = await ask('conv-list-2', 'And the parking?', first.requestId);
    await db.prisma.coreRequest.update({
      where: { id: follow.requestId },
      data: { status: 'completed' },
    });
    const second = await ask('conv-list-3', 'Draft the rental ad');

    const listed = await listOwnerConversations(db.prisma, {
      organizationId: owner.organizationId,
      actorId: owner.ownerId,
    });
    expect(listed.items.map((item) => item.requestId)).toEqual([
      second.requestId,
      follow.requestId,
    ]);
    expect(listed.items[0]?.preview).toBe('Draft the rental ad');
    expect(listed.items[1]?.preview).toBe('And the parking?');

    const opened = await conversation(
      get(`/api/v1/core/conversation?requestId=${follow.requestId}`),
    );
    expect(opened.status).toBe(200);
    const page = (await opened.json()) as { items: Array<{ message: string | null }> };
    expect(page.items.map((item) => item.message)).toEqual([
      'And the parking?',
      'Lease for unit 4',
    ]);
  });

  it('does not list another actor or another organization', async () => {
    await ask('conv-list-own', 'Owner thread');
    await db.prisma.coreRequest.create({
      data: {
        id: 'cr_other_actor',
        organizationId: owner.organizationId,
        actorId: 'someone-else',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; ask synthetic',
        workflowId: 'step6.readonly',
        workflowVersion: '1',
        status: 'completed',
        idempotencyKey: 'other-actor-key',
      },
    });
    await db.prisma.coreRequest.create({
      data: {
        id: 'cr_other_org',
        organizationId: 'org_elsewhere',
        actorId: owner.ownerId,
        source: 'owner',
        derivedDescription: 'step6.readonly v1; ask synthetic',
        workflowId: 'step6.readonly',
        workflowVersion: '1',
        status: 'completed',
        idempotencyKey: 'other-org-key',
      },
    });
    const listed = await listOwnerConversations(db.prisma, {
      organizationId: owner.organizationId,
      actorId: owner.ownerId,
    });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.preview).toBe('Owner thread');
  });

  it('requires an owner session and the Core flag', async () => {
    vi.mocked(requireOwnerSession).mockResolvedValue(null);
    expect((await conversations(get('/api/v1/core/conversations'))).status).toBe(401);
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'false';
    expect((await conversations(get('/api/v1/core/conversations'))).status).toBe(403);
  });
});
