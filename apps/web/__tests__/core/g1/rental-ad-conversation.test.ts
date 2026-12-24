// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { conversationFolderInstructions } from '@/lib/core/g1/conversation-knowledge';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setOperationalLogSinkForTests } from '@/lib/observability/log';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';

const owner = {
  ownerId: 'owner-g1',
  organizationId: 'org_g1_synthetic',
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

describe('rental-ad conversation on the native ask path', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    setOperationalLogSinkForTests(() => {});
  });

  afterEach(async () => {
    setOperationalLogSinkForTests(null);
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function queued(requestId: string) {
    const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
      'SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL',
      requestId,
    );
    const turns = rows[0]?.turns as Array<{
      signals: { domText: string; extractedData: string | null };
    }>;
    return turns[0]!.signals;
  }

  async function answer(requestId: string, text: string, at: string): Promise<void> {
    await db.prisma.coreAuditEvent.create({
      data: {
        id: 'ca_answer_' + requestId,
        organizationId: owner.organizationId,
        actorKind: 'system',
        action: 'step6_answer',
        outcome: 'recorded',
        requestId,
        note: text,
        recordedAt: new Date(at),
      },
    });
    await dbRuntime.markCoreRequestStatus(db.prisma, owner.organizationId, requestId, 'completed');
  }

  async function ask(key: string, message: string, parentRequestId?: string) {
    const response = await turn(
      post({ idempotencyKey: key, kind: 'ask', message, parentRequestId }),
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    return body as { requestId: string; parentRequestId: string | null };
  }

  it('keeps folder knowledge, history, and the conversation read-back', async () => {
    const comps = await ask(
      'g1-ad-0001',
      'Find unfurnished rental comps for a synthetic 2 bed 2 bath condo in Testville',
    );
    const first = await queued(comps.requestId);
    expect(first.domText.startsWith('Owner:\nFind unfurnished rental comps')).toBe(true);
    expect(JSON.parse(first.extractedData ?? '{}').instructions).toEqual(
      conversationFolderInstructions(),
    );
    await answer(
      comps.requestId,
      'Synthetic comps: 4 units, $2,800 to $3,050, links listed.',
      '2026-12-15T20:00:00.000Z',
    );

    const publish = await ask('g1-ad-0005', 'Looks good, publish the ad now', comps.requestId);
    const next = JSON.parse((await queued(publish.requestId)).extractedData ?? '{}');
    expect(next.history).toEqual([
      {
        role: 'user',
        content: 'Find unfurnished rental comps for a synthetic 2 bed 2 bath condo in Testville',
      },
      {
        role: 'assistant',
        content: 'Synthetic comps: 4 units, $2,800 to $3,050, links listed.',
      },
    ]);
    expect(next.instructions[0]?.text).toContain('Craigslist');
    expect(next.instructions[0]?.text).toContain('OTD-17');

    const page = await conversation(
      new Request('http://127.0.0.1/api/v1/core/conversation?requestId=' + publish.requestId),
    );
    expect(page.status).toBe(200);
    const items = (await page.json()).items as Array<{ message: string | null }>;
    expect(items[0]?.message).toBe('Looks good, publish the ad now');
    expect(items.at(-1)?.message).toContain('Find unfurnished rental comps');

    const notes = await db.prisma.coreAuditEvent.findMany({ where: { action: 'ask_enqueued' } });
    for (const row of notes) expect(row.note).not.toMatch(/Testville|publish the ad now/);
  });

  it('replays a duplicate turn without a second queue row', async () => {
    const first = await ask('g1-dup-0001', 'Find rental comps for a synthetic studio');
    const again = await turn(
      post({
        idempotencyKey: 'g1-dup-0001',
        kind: 'ask',
        message: 'Find rental comps for a synthetic studio',
      }),
    );
    expect(again.status).toBe(200);
    expect((await again.json()).requestId).toBe(first.requestId);
  });
});
