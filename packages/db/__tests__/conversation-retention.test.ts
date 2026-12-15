/**
 * Provisional 90-day raw conversation retention (Director ruling pt3u item 3).
 */
import { describe, expect, it } from 'vitest';
import { conversationTextRetained, CONVERSATION_RETENTION_DAYS } from '@aicaa/rocket-core';
import { createCoreRequest, markCoreRequestStatus } from '../src/core/core-repository.js';
import {
  heldConversationRequestIds,
  placeConversationHold,
  purgeExpiredConversationText,
  REDACTED_ANSWER_NOTE,
  releaseConversationHold,
} from '../src/core/retention.js';
import { isPersistenceError } from '../src/errors/persistence-errors.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const DAY = 86_400_000;
const NOW = new Date('2026-12-15T20:00:00.000Z');

async function turn(
  db: TestDatabase,
  org: string,
  key: string,
  input: { ageDays: number; status: string; queueStatus?: string },
) {
  const created = await createCoreRequest(db.prisma, {
    organizationId: org,
    actorId: 'owner',
    source: 'owner',
    derivedDescription: 'step6.readonly v1; ask 00; chars 4',
    workflowId: 'step6.readonly',
    workflowVersion: '1',
    idempotencyKey: key,
  });
  const id = created.record.id;
  if (input.status !== 'pending') {
    await markCoreRequestStatus(db.prisma, org, id, 'running');
    if (input.status !== 'running')
      await markCoreRequestStatus(db.prisma, org, id, input.status as never);
  }
  await db.prisma.coreRequest.update({
    where: { id },
    data: { createdAt: new Date(NOW.getTime() - input.ageDays * DAY) },
  });
  await db.prisma.$executeRawUnsafe(
    `INSERT INTO "execution_task_queue"
       ("id", "organization_id", "task_id", "capability_id", "turns", "status", "updated_at")
     VALUES ($1, $2, $3, 'step6.readonly', $4::jsonb, $5, $6::timestamptz)`,
    `q6_${id}`,
    org,
    id,
    JSON.stringify([{ action: null, signals: { domText: `raw ${key}` } }]),
    input.queueStatus ?? 'done',
    NOW.toISOString(),
  );
  await db.prisma.coreAuditEvent.create({
    data: {
      id: `ca_answer_${id}`,
      organizationId: org,
      actorKind: 'system',
      action: 'step6_answer',
      outcome: 'recorded',
      requestId: id,
      note: `answer ${key}`,
      recordedAt: NOW,
    },
  });
  return id;
}

async function rawText(db: TestDatabase, id: string) {
  const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
    'SELECT "turns" FROM "execution_task_queue" WHERE "task_id" = $1',
    id,
  );
  const audit = await db.prisma.coreAuditEvent.findFirst({
    where: { requestId: id, action: 'step6_answer' },
  });
  return { turns: rows[0]?.turns, answer: audit?.note };
}

describe('conversation retention policy', () => {
  it('keeps active and held requests, and expires finished ones after 90 days', () => {
    expect(CONVERSATION_RETENTION_DAYS).toBe(90);
    const old = new Date(NOW.getTime() - 91 * DAY);
    const recent = new Date(NOW.getTime() - 89 * DAY);
    expect(conversationTextRetained({ status: 'completed', createdAt: old }, false, NOW)).toBe(
      false,
    );
    expect(conversationTextRetained({ status: 'completed', createdAt: recent }, false, NOW)).toBe(
      true,
    );
    expect(conversationTextRetained({ status: 'completed', createdAt: old }, true, NOW)).toBe(true);
    for (const status of ['pending', 'running', 'awaiting_approval']) {
      expect(conversationTextRetained({ status, createdAt: old }, false, NOW)).toBe(true);
    }
    for (const status of ['failed', 'cancelled', 'outcome_uncertain']) {
      expect(conversationTextRetained({ status, createdAt: old }, false, NOW)).toBe(false);
    }
  });
});

describe('conversation retention purge', () => {
  it('redacts expired finished turns only, honours holds and active work, and is idempotent', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-retention';
      const expired = await turn(db, org, 'expired', { ageDays: 91, status: 'completed' });
      const failed = await turn(db, org, 'failed', { ageDays: 120, status: 'failed' });
      const recent = await turn(db, org, 'recent', { ageDays: 10, status: 'completed' });
      const active = await turn(db, org, 'active', {
        ageDays: 200,
        status: 'running',
        queueStatus: 'running',
      });
      const held = await turn(db, org, 'held', { ageDays: 150, status: 'completed' });
      const other = await turn(db, 'org-other', 'other', { ageDays: 150, status: 'completed' });
      await placeConversationHold(db.prisma, {
        organizationId: org,
        requestId: held,
        reason: 'legal',
        placedBy: 'owner',
        now: NOW,
      });
      expect(await heldConversationRequestIds(db.prisma, org, [held, expired])).toEqual(
        new Set([held]),
      );

      const first = await purgeExpiredConversationText(db.prisma, {
        now: NOW,
        organizationId: org,
      });
      expect(first).toMatchObject({ queueRowsRedacted: 2, answersRedacted: 2 });
      for (const id of [expired, failed]) {
        expect(await rawText(db, id)).toEqual({ turns: [], answer: REDACTED_ANSWER_NOTE });
      }
      for (const [id, key] of [
        [recent, 'recent'],
        [active, 'active'],
        [held, 'held'],
        [other, 'other'],
      ] as const) {
        const text = await rawText(db, id);
        expect(JSON.stringify(text.turns)).toContain(`raw ${key}`);
        expect(text.answer).toBe(`answer ${key}`);
      }
      // Core rows are kept; only raw text is removed.
      expect(await db.prisma.coreRequest.count({ where: { id: { in: [expired, failed] } } })).toBe(
        2,
      );

      expect(
        await purgeExpiredConversationText(db.prisma, { now: NOW, organizationId: org }),
      ).toMatchObject({
        queueRowsRedacted: 0,
        answersRedacted: 0,
      });

      expect(
        await releaseConversationHold(db.prisma, {
          organizationId: org,
          requestId: held,
          releasedBy: 'owner',
          now: NOW,
        }),
      ).toEqual({ released: true });
      expect(await heldConversationRequestIds(db.prisma, org, [held])).toEqual(new Set());
      expect(await purgeExpiredConversationText(db.prisma, { now: NOW })).toMatchObject({
        queueRowsRedacted: 2,
        answersRedacted: 2,
      });
      expect(await rawText(db, other)).toEqual({ turns: [], answer: REDACTED_ANSWER_NOTE });
    } finally {
      await db.close();
    }
  });

  it('places a hold only on a request in the same organization', async () => {
    const db = await createTestDatabase();
    try {
      const id = await turn(db, 'org-a', 'mine', { ageDays: 1, status: 'completed' });
      const error = await placeConversationHold(db.prisma, {
        organizationId: 'org-b',
        requestId: id,
        reason: 'professional',
        placedBy: 'owner',
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect(isPersistenceError(error) && error.code).toBe('NOT_FOUND');
      expect(await db.prisma.coreRetentionHold.count()).toBe(0);
      await expect(
        placeConversationHold(db.prisma, {
          organizationId: 'org-a',
          requestId: id,
          reason: 'personal' as never,
          placedBy: 'owner',
          now: NOW,
        }),
      ).rejects.toThrow('Unknown conversation hold reason.');
    } finally {
      await db.close();
    }
  });

  it('creates the hold table deny-by-default with row level security', async () => {
    const db = await createTestDatabase();
    try {
      const rows = await db.pglite.query<{ relrowsecurity: boolean }>(
        "SELECT relrowsecurity FROM pg_class WHERE relname = 'core_retention_hold'",
      );
      expect(rows.rows).toEqual([{ relrowsecurity: true }]);
      const policies = await db.pglite.query(
        "SELECT policyname FROM pg_policies WHERE tablename = 'core_retention_hold'",
      );
      expect(policies.rows).toEqual([]);
    } finally {
      await db.close();
    }
  });
});
