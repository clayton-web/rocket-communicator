/**
 * Provisional 90-day raw conversation retention (Director rulings pt3u item 3 and
 * pt5u items 1-2): attributable, verifiable purge and audited holds.
 */
import { describe, expect, it } from 'vitest';
import { conversationTextRetained, CONVERSATION_RETENTION_DAYS } from '@aicaa/rocket-core';
import { createCoreRequest, markCoreRequestStatus } from '../src/core/core-repository.js';
import {
  heldConversationRequestIds,
  placeConversationHold,
  purgeExpiredConversationText,
  redactedAnswerNote,
  releaseConversationHold,
  requestIdsSha256,
  verifyConversationPurge,
} from '../src/core/retention.js';
import { isPersistenceError } from '../src/errors/persistence-errors.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const DAY = 86_400_000;
const NOW = new Date(Date.now() - 60_000);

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
    if (input.status !== 'running') {
      await markCoreRequestStatus(db.prisma, org, id, input.status as never);
    }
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

/** Every column except the two text fields a purge may change. */
async function durableSnapshot(db: TestDatabase) {
  const audit = await db.pglite.query(
    'SELECT id, organization_id, actor_kind, owner_id, action, outcome, request_id, execution_id, correlation_id, recorded_at FROM core_audit_event ORDER BY id',
  );
  const queue = await db.pglite.query(
    'SELECT id, organization_id, task_id, capability_id, provider, model_id, status, operation_key, payload_digest, created_at FROM execution_task_queue ORDER BY id',
  );
  const requests = await db.pglite.query('SELECT * FROM core_request ORDER BY id');
  const holds = await db.pglite.query('SELECT * FROM core_retention_hold ORDER BY request_id');
  return { audit: audit.rows, queue: queue.rows, requests: requests.rows, holds: holds.rows };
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
  it('redacts only expired, finished, unheld text in one organization and records a verifiable run', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-retention';
      const expired = await turn(db, org, 'expired', { ageDays: 91, status: 'completed' });
      const failed = await turn(db, org, 'failed', { ageDays: 120, status: 'failed' });
      const recent = await turn(db, org, 'recent', { ageDays: 89, status: 'completed' });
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
        placedBy: 'records-officer',
      });
      expect(await heldConversationRequestIds(db.prisma, org, [held, expired])).toEqual(
        new Set([held]),
      );
      const before = await durableSnapshot(db);

      const first = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:clayton',
      });
      expect(first).toMatchObject({ queueRowsRedacted: 2, answersRedacted: 2 });
      expect(first.requestIdsSha256).toBe(requestIdsSha256([expired, failed]));
      for (const id of [expired, failed]) {
        expect(await rawText(db, id)).toEqual({
          turns: [{ retentionPurge: first.auditEventId }],
          answer: redactedAnswerNote(first.auditEventId),
        });
        expect((await rawText(db, id)).answer).toBe(
          `[redacted: conversation retention ${first.auditEventId}]`,
        );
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

      // Durable evidence is intact: no row deleted, no other column changed.
      // The only new audit row is the run's own event.
      const after = await durableSnapshot(db);
      expect(after.queue).toEqual(before.queue);
      expect(after.requests).toEqual(before.requests);
      expect(after.holds).toEqual(before.holds);
      expect(
        after.audit.filter((row) => (row as { id: string }).id !== first.auditEventId),
      ).toEqual(before.audit);
      const event = await db.prisma.coreAuditEvent.findUniqueOrThrow({
        where: { id: first.auditEventId },
      });
      expect(event).toMatchObject({
        organizationId: org,
        actorKind: 'operator',
        action: 'conversation_text_purged',
        requestId: null,
      });
      expect(JSON.parse(event.note)).toEqual({
        by: 'operator:clayton',
        cutoff: first.cutoff.toISOString(),
        retentionDays: 90,
        queueRowsRedacted: 2,
        answersRedacted: 2,
        requestCount: 2,
        requestIdsSha256: first.requestIdsSha256,
        queueRowsSkippedActive: 0,
      });
      expect(
        await verifyConversationPurge(db.prisma, {
          organizationId: org,
          auditEventId: first.auditEventId,
        }),
      ).toEqual({ ok: true, problems: [], requestIds: [expired, failed].sort() });

      // A second run redacts nothing but is still recorded.
      const second = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:clayton',
      });
      expect(second).toMatchObject({ queueRowsRedacted: 0, answersRedacted: 0 });
      expect(second.auditEventId).not.toBe(first.auditEventId);
      const verifiedSecond = await verifyConversationPurge(db.prisma, {
        organizationId: org,
        auditEventId: second.auditEventId,
      });
      expect(verifiedSecond.ok).toBe(true);
      // The run is not visible from another organization.
      const foreign = await verifyConversationPurge(db.prisma, {
        organizationId: 'org-other',
        auditEventId: first.auditEventId,
      });
      expect(foreign.problems).toEqual(['purge event not found']);

      const release = await releaseConversationHold(db.prisma, {
        organizationId: org,
        requestId: held,
        releasedBy: 'records-officer',
      });
      expect(release.released).toBe(true);
      const third = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator:clayton',
      });
      expect(third).toMatchObject({ queueRowsRedacted: 1, answersRedacted: 1 });
      expect(await rawText(db, other)).toMatchObject({ answer: 'answer other' });
    } finally {
      await db.close();
    }
  });

  it('detects a run whose marked rows no longer match its event', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-tamper';
      const a = await turn(db, org, 'a', { ageDays: 100, status: 'completed' });
      await turn(db, org, 'b', { ageDays: 100, status: 'completed' });
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator',
      });
      await db.prisma.coreAuditEvent.update({
        where: { id: `ca_answer_${a}` },
        data: { note: 'restored text' },
      });
      const result = await verifyConversationPurge(db.prisma, {
        organizationId: org,
        auditEventId: run.auditEventId,
      });
      expect(result.ok).toBe(false);
      expect(result.problems).toContain('answer count differs');
    } finally {
      await db.close();
    }
  });

  it('redacts an answer that only imitates the marker prefix', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-imitation';
      const id = await turn(db, org, 'imitation', { ageDays: 100, status: 'completed' });
      await db.prisma.coreAuditEvent.update({
        where: { id: `ca_answer_${id}` },
        data: { note: '[redacted: conversation retention] but the real answer follows' },
      });
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator',
      });
      expect(run.answersRedacted).toBe(1);
      expect((await rawText(db, id)).answer).toBe(redactedAnswerNote(run.auditEventId));
    } finally {
      await db.close();
    }
  });

  it('refuses a purge without an actor and accepts no caller time', async () => {
    const db = await createTestDatabase();
    try {
      await expect(
        purgeExpiredConversationText(db.prisma, { organizationId: 'org', ranBy: ' ' }),
      ).rejects.toThrow('actor');
      // The SQL function has no time parameter: a backdated call does not exist.
      await expect(
        db.pglite.query(
          "SELECT * FROM core_purge_expired_conversation_text('org', 'operator', now() - interval '30 days', 500)",
        ),
      ).rejects.toThrow(/does not exist/);
      await expect(
        db.pglite.query("SELECT * FROM core_purge_expired_conversation_text('org', '')"),
      ).rejects.toThrow('actor');
      expect(
        await db.prisma.coreAuditEvent.count({ where: { action: 'conversation_text_purged' } }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('records the run at server time and derives the cutoff from it', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-clock';
      const id = await turn(db, org, 'clock', { ageDays: 100, status: 'completed' });
      const startedAt = Date.now();
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator',
      });
      const endedAt = Date.now();
      expect(run.ranAt.getTime()).toBeGreaterThanOrEqual(startedAt - 1);
      expect(run.ranAt.getTime()).toBeLessThanOrEqual(endedAt);
      expect(run.cutoff.getTime()).toBe(run.ranAt.getTime() - CONVERSATION_RETENTION_DAYS * DAY);
      const event = await db.prisma.coreAuditEvent.findUniqueOrThrow({
        where: { id: run.auditEventId },
      });
      expect(event.recordedAt.getTime()).toBe(run.ranAt.getTime());
      expect(JSON.parse(event.note).cutoff).toBe(run.cutoff.toISOString());
      const queue = await db.prisma.$queryRawUnsafe<Array<{ updated_at: Date }>>(
        'SELECT "updated_at" FROM "execution_task_queue" WHERE "task_id" = $1',
        id,
      );
      expect(new Date(queue[0]?.updated_at ?? 0).getTime()).toBe(run.ranAt.getTime());
      expect(
        (
          await verifyConversationPurge(db.prisma, {
            organizationId: org,
            auditEventId: run.auditEventId,
          })
        ).ok,
      ).toBe(true);

      // An event moved back in time no longer matches its own cutoff.
      await db.prisma.coreAuditEvent.update({
        where: { id: run.auditEventId },
        data: { recordedAt: new Date(run.ranAt.getTime() - 30 * DAY) },
      });
      const moved = await verifyConversationPurge(db.prisma, {
        organizationId: org,
        auditEventId: run.auditEventId,
      });
      expect(moved.problems).toContain('cutoff does not match the run time');
    } finally {
      await db.close();
    }
  });

  it('flags a request whose hold was placed before the run time', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-hold-window';
      const id = await turn(db, org, 'window', { ageDays: 100, status: 'completed' });
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator',
      });
      expect(run.answersRedacted).toBe(1);
      // A hold placed after the run is not a problem for that run.
      await placeConversationHold(db.prisma, {
        organizationId: org,
        requestId: id,
        reason: 'legal',
        placedBy: 'records-officer',
      });
      const later = await verifyConversationPurge(db.prisma, {
        organizationId: org,
        auditEventId: run.auditEventId,
      });
      expect(later).toMatchObject({ ok: true, problems: [] });
      // A hold whose server time is before the run means the run ignored it.
      await db.prisma.coreRetentionHold.update({
        where: { organizationId_requestId: { organizationId: org, requestId: id } },
        data: { placedAt: new Date(run.ranAt.getTime() - 1) },
      });
      const earlier = await verifyConversationPurge(db.prisma, {
        organizationId: org,
        auditEventId: run.auditEventId,
      });
      expect(earlier.problems).toEqual([`${id} was on hold`]);
    } finally {
      await db.close();
    }
  });

  it('skips a queue row only when it is exactly one well-formed marker', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-queue-marker';
      const marker = 'ca_purge_' + '0'.repeat(32);
      const cases = {
        exact: [{ retentionPurge: marker }],
        extraKey: [{ retentionPurge: marker, signals: { domText: 'raw extra' } }],
        extraTurn: [{ retentionPurge: marker }, { signals: { domText: 'raw second' } }],
        malformed: [{ retentionPurge: 'not-a-purge-id' }],
      } as const;
      const ids: Record<string, string> = {};
      for (const [key, turns] of Object.entries(cases)) {
        const id = await turn(db, org, key, { ageDays: 100, status: 'completed' });
        await db.prisma.$executeRawUnsafe(
          'UPDATE "execution_task_queue" SET "turns" = $1::jsonb WHERE "task_id" = $2',
          JSON.stringify(turns),
          id,
        );
        ids[key] = id;
      }
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator',
      });
      expect(run.queueRowsRedacted).toBe(3);
      expect((await rawText(db, ids.exact ?? '')).turns).toEqual(cases.exact);
      for (const key of ['extraKey', 'extraTurn', 'malformed']) {
        const text = await rawText(db, ids[key] ?? '');
        expect(text.turns).toEqual([{ retentionPurge: run.auditEventId }]);
        expect(text.answer).toBe(redactedAnswerNote(run.auditEventId));
      }
      // The exact answer marker of every redacted request names this run.
      expect((await rawText(db, ids.exact ?? '')).answer).toBe(
        `[redacted: conversation retention ${run.auditEventId}]`,
      );
      expect(
        (
          await verifyConversationPurge(db.prisma, {
            organizationId: org,
            auditEventId: run.auditEventId,
          })
        ).ok,
      ).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('keeps the temp table in pg_temp when public has a table of the same name', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-temp';
      const id = await turn(db, org, 'temp', { ageDays: 100, status: 'completed' });
      await db.pglite.exec(
        "CREATE TABLE public.core_purge_expired (id VARCHAR PRIMARY KEY); INSERT INTO public.core_purge_expired VALUES ('decoy')",
      );
      const run = await purgeExpiredConversationText(db.prisma, {
        organizationId: org,
        ranBy: 'operator',
      });
      expect(run.answersRedacted).toBe(1);
      expect((await rawText(db, id)).answer).toBe(redactedAnswerNote(run.auditEventId));
      const decoy = await db.pglite.query('SELECT id FROM public.core_purge_expired');
      expect(decoy.rows).toEqual([{ id: 'decoy' }]);
    } finally {
      await db.close();
    }
  });
});

describe('conversation holds', () => {
  it('audits placement and release, keeps the released row, and reopens on a new hold', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-hold';
      const id = await turn(db, org, 'h', { ageDays: 1, status: 'completed' });
      const placed = await placeConversationHold(db.prisma, {
        organizationId: org,
        requestId: id,
        reason: 'professional',
        placedBy: 'records-officer',
      });
      const row = await db.prisma.coreRetentionHold.findFirstOrThrow({ where: { requestId: id } });
      expect(row).toMatchObject({
        reason: 'professional',
        placedBy: 'records-officer',
        releasedAt: null,
      });
      const placedEvent = await db.prisma.coreAuditEvent.findUniqueOrThrow({
        where: { id: placed.auditEventId },
      });
      expect(placedEvent).toMatchObject({
        organizationId: org,
        actorKind: 'operator',
        action: 'retention_hold_placed',
        requestId: id,
      });
      expect(JSON.parse(placedEvent.note)).toEqual({
        by: 'records-officer',
        reason: 'professional',
      });

      const released = await releaseConversationHold(db.prisma, {
        organizationId: org,
        requestId: id,
        releasedBy: 'counsel',
      });
      expect(released.released).toBe(true);
      const kept = await db.prisma.coreRetentionHold.findFirstOrThrow({ where: { requestId: id } });
      expect(kept.releasedBy).toBe('counsel');
      expect(kept.releasedAt).not.toBeNull();
      const releasedEvent = await db.prisma.coreAuditEvent.findUniqueOrThrow({
        where: { id: released.auditEventId ?? '' },
      });
      expect(releasedEvent.action).toBe('retention_hold_released');
      expect(JSON.parse(releasedEvent.note)).toEqual({ by: 'counsel', reason: 'professional' });

      expect(
        await releaseConversationHold(db.prisma, {
          organizationId: org,
          requestId: id,
          releasedBy: 'counsel',
        }),
      ).toEqual({ released: false, auditEventId: null });
      await placeConversationHold(db.prisma, {
        organizationId: org,
        requestId: id,
        reason: 'legal',
        placedBy: 'counsel',
      });
      expect(await heldConversationRequestIds(db.prisma, org, [id])).toEqual(new Set([id]));
      expect(await db.prisma.coreRetentionHold.count()).toBe(1);
      expect(
        await db.prisma.coreAuditEvent.count({
          where: { requestId: id, action: { startsWith: 'retention_hold_' } },
        }),
      ).toBe(3);
    } finally {
      await db.close();
    }
  });

  it('places a hold only on a request in the same organization, with a known reason and an actor', async () => {
    const db = await createTestDatabase();
    try {
      const id = await turn(db, 'org-a', 'mine', { ageDays: 1, status: 'completed' });
      const error = await placeConversationHold(db.prisma, {
        organizationId: 'org-b',
        requestId: id,
        reason: 'professional',
        placedBy: 'owner',
      }).catch((caught: unknown) => caught);
      expect(isPersistenceError(error) && error.code).toBe('NOT_FOUND');
      await expect(
        placeConversationHold(db.prisma, {
          organizationId: 'org-a',
          requestId: id,
          reason: 'personal' as never,
          placedBy: 'owner',
        }),
      ).rejects.toThrow('Unknown conversation hold reason.');
      await expect(
        placeConversationHold(db.prisma, {
          organizationId: 'org-a',
          requestId: id,
          reason: 'legal',
          placedBy: '',
        }),
      ).rejects.toThrow('actor');
      // The SQL function refuses the same inputs when called directly.
      await expect(
        db.pglite.query("SELECT core_place_retention_hold('org-b', $1, 'legal', 'owner')", [id]),
      ).rejects.toThrow('not found');
      expect(await db.prisma.coreRetentionHold.count()).toBe(0);
      expect(
        await db.prisma.coreAuditEvent.count({
          where: { action: { startsWith: 'retention_hold_' } },
        }),
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('creates the hold table and functions deny-by-default', async () => {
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
      const functions = await db.pglite.query<{
        proname: string;
        acl: string | null;
        secdef: boolean;
      }>(
        "SELECT proname, proacl::text AS acl, prosecdef AS secdef FROM pg_proc WHERE proname IN ('core_place_retention_hold', 'core_release_retention_hold', 'core_purge_expired_conversation_text') ORDER BY proname",
      );
      expect(functions.rows.map((row) => row.proname)).toEqual([
        'core_place_retention_hold',
        'core_purge_expired_conversation_text',
        'core_release_retention_hold',
      ]);
      for (const row of functions.rows) {
        expect(row.secdef).toBe(false);
        // A non-null ACL with no entry for PUBLIC (which starts with "=").
        expect(row.acl).not.toBeNull();
        expect(row.acl ?? '').not.toMatch(/(^\{|,)=/);
      }
    } finally {
      await db.close();
    }
  });
});
