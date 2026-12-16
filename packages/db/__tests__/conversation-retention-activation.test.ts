/**
 * Activation corrections for conversation retention (Director ruling pt8u §B):
 * F4 copied context, F11 still-queued rows, F1 the scheduler entry point.
 */
import { describe, expect, it } from 'vitest';
import {
  createCoreExecution,
  createCoreRequest,
  markCoreRequestStatus,
} from '../src/core/core-repository.js';
import {
  placeConversationHold,
  purgeAllExpiredConversationText,
  purgeExpiredConversationText,
  redactedAnswerNote,
  releaseConversationHold,
  verifyConversationPurge,
} from '../src/core/retention.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const DAY = 86_400_000;
const NOW = new Date(Date.now() - 60_000);

async function turn(
  db: TestDatabase,
  org: string,
  key: string,
  input: {
    ageDays: number;
    status: string;
    queueStatus?: string;
    parentId?: string;
    contextIds?: string[];
  },
) {
  const created = await createCoreRequest(db.prisma, {
    organizationId: org,
    actorId: 'owner',
    source: 'owner',
    derivedDescription: 'step6.readonly v1; ask 00; chars 4',
    workflowId: 'step6.readonly',
    workflowVersion: '1',
    idempotencyKey: key,
    parentId: input.parentId ?? null,
  });
  const id = created.record.id;
  if (input.status !== 'pending') {
    await markCoreRequestStatus(db.prisma, org, id, 'running');
    if (input.status !== 'running') {
      await markCoreRequestStatus(db.prisma, org, id, input.status as never);
    }
  }
  const createdAt = new Date(NOW.getTime() - input.ageDays * DAY);
  await db.prisma.coreRequest.update({ where: { id }, data: { createdAt } });
  if (input.contextIds) {
    await createCoreExecution(db.prisma, {
      requestId: id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: createdAt,
      contextRefs: { conversationRequestIds: input.contextIds },
    });
  }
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

async function queueRow(db: TestDatabase, id: string) {
  const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown; status: string }>>(
    'SELECT "turns", "status" FROM "execution_task_queue" WHERE "task_id" = $1',
    id,
  );
  const audit = await db.prisma.coreAuditEvent.findFirst({
    where: { requestId: id, action: 'step6_answer' },
  });
  return { turns: rows[0]?.turns, status: rows[0]?.status, answer: audit?.note };
}

async function verified(db: TestDatabase, org: string, auditEventId: string) {
  return verifyConversationPurge(db.prisma, { organizationId: org, auditEventId });
}

describe('F4: copied context follows its sources', () => {
  it('expires a copy with its oldest source and keeps it while a source is held', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-f4';
      const old = await turn(db, org, 'old', { ageDays: 95, status: 'completed' });
      const heldSource = await turn(db, org, 'held-source', { ageDays: 120, status: 'completed' });
      const fresh = await turn(db, org, 'fresh', { ageDays: 10, status: 'completed' });
      // Asks: sources listed in context_refs.
      const copiesOld = await turn(db, org, 'copies-old', {
        ageDays: 30,
        status: 'completed',
        parentId: old,
        contextIds: [old],
      });
      const copiesHeld = await turn(db, org, 'copies-held', {
        ageDays: 30,
        status: 'completed',
        contextIds: [heldSource],
      });
      const copiesFresh = await turn(db, org, 'copies-fresh', {
        ageDays: 5,
        status: 'completed',
        parentId: fresh,
        contextIds: [fresh],
      });
      // An ask whose context list is empty copied nothing, even with an old parent.
      const noCopy = await turn(db, org, 'no-copy', {
        ageDays: 20,
        status: 'completed',
        parentId: old,
        contextIds: [],
      });
      // An older follow-up without context_refs falls back to its parent.
      const legacy = await turn(db, org, 'legacy', {
        ageDays: 40,
        status: 'completed',
        parentId: old,
      });
      await placeConversationHold(db.prisma, {
        organizationId: org,
        requestId: heldSource,
        reason: 'legal',
        placedBy: 'records-officer',
      });

      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:test',
      });
      for (const id of [old, copiesOld, legacy]) {
        const row = await queueRow(db, id);
        expect(row.turns).toEqual([{ retentionPurge: run.auditEventId }]);
        expect(row.answer).toBe(redactedAnswerNote(run.auditEventId));
      }
      for (const [id, key] of [
        [heldSource, 'held-source'],
        [copiesHeld, 'copies-held'],
        [fresh, 'fresh'],
        [copiesFresh, 'copies-fresh'],
        [noCopy, 'no-copy'],
      ] as const) {
        const row = await queueRow(db, id);
        expect(JSON.stringify(row.turns)).toContain(`raw ${key}`);
        expect(row.answer).toBe(`answer ${key}`);
      }
      expect(await verified(db, org, run.auditEventId)).toMatchObject({ ok: true, problems: [] });

      // Releasing the source's hold lets both the source and its copy go on the next run.
      await releaseConversationHold(db.prisma, {
        organizationId: org,
        requestId: heldSource,
        releasedBy: 'records-officer',
      });
      const second = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:test',
      });
      for (const id of [heldSource, copiesHeld]) {
        expect((await queueRow(db, id)).turns).toEqual([{ retentionPurge: second.auditEventId }]);
      }
      expect((await verified(db, org, second.auditEventId)).ok).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('flags a run that redacted a copy while its source was on hold', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-f4-verify';
      const source = await turn(db, org, 'src', { ageDays: 100, status: 'completed' });
      const copy = await turn(db, org, 'copy', {
        ageDays: 20,
        status: 'completed',
        contextIds: [source],
      });
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:test',
      });
      expect((await queueRow(db, copy)).turns).toEqual([{ retentionPurge: run.auditEventId }]);
      // A hold recorded as placed before the run on the source means the copy should have stayed.
      await placeConversationHold(db.prisma, {
        organizationId: org,
        requestId: source,
        reason: 'legal',
        placedBy: 'records-officer',
      });
      await db.prisma.coreRetentionHold.updateMany({
        where: { organizationId: org, requestId: source },
        data: { placedAt: new Date(run.ranAt.getTime() - 1000) },
      });
      const check = await verified(db, org, run.auditEventId);
      expect(check.ok).toBe(false);
      expect(check.problems).toContain(`${copy} copies text that was on hold`);
    } finally {
      await db.close();
    }
  });
});

describe('F11: a still-queued row of a finished request', () => {
  it('is redacted and cancelled in the same run; a leased row is skipped and counted', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-f11';
      const queued = await turn(db, org, 'queued', {
        ageDays: 100,
        status: 'cancelled',
        queueStatus: 'queued',
      });
      const leased = await turn(db, org, 'leased', {
        ageDays: 100,
        status: 'failed',
        queueStatus: 'leased',
      });
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:test',
      });
      expect(await queueRow(db, queued)).toEqual({
        turns: [{ retentionPurge: run.auditEventId }],
        status: 'cancelled',
        answer: redactedAnswerNote(run.auditEventId),
      });
      const kept = await queueRow(db, leased);
      expect(JSON.stringify(kept.turns)).toContain('raw leased');
      expect(kept.status).toBe('leased');
      const event = await db.prisma.coreAuditEvent.findUniqueOrThrow({
        where: { id: run.auditEventId },
      });
      expect(JSON.parse(event.note)).toMatchObject({
        queueRowsRedacted: 1,
        queueRowsSkippedActive: 1,
      });
      expect((await verified(db, org, run.auditEventId)).ok).toBe(true);
    } finally {
      await db.close();
    }
  });
});

describe('F1: scheduler entry point', () => {
  it('purges every organization until nothing is left, each run attributable', async () => {
    const db = await createTestDatabase();
    try {
      const a = await turn(db, 'org-a', 'a', { ageDays: 100, status: 'completed' });
      const b = await turn(db, 'org-b', 'b', { ageDays: 100, status: 'completed' });
      const keep = await turn(db, 'org-b', 'keep', { ageDays: 1, status: 'completed' });
      const result = await purgeAllExpiredConversationText(db.prisma, {
        ranBy: 'pg_cron:core-retention-daily',
      });
      expect(result).toEqual([
        { organizationId: 'org-a', runs: 2, queueRowsRedacted: 1, answersRedacted: 1 },
        { organizationId: 'org-b', runs: 2, queueRowsRedacted: 1, answersRedacted: 1 },
      ]);
      for (const id of [a, b]) {
        expect(JSON.stringify((await queueRow(db, id)).turns)).toContain('ca_purge_');
      }
      expect((await queueRow(db, keep)).answer).toBe('answer keep');
      const events = await db.prisma.coreAuditEvent.findMany({
        where: { action: 'conversation_text_purged' },
      });
      expect(events).toHaveLength(4);
      for (const event of events) {
        expect(JSON.parse(event.note).by).toBe('pg_cron:core-retention-daily');
        expect((await verified(db, event.organizationId, event.id)).ok).toBe(true);
      }
      await expect(purgeAllExpiredConversationText(db.prisma, { ranBy: ' ' })).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});
