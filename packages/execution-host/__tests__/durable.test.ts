import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { readConsequentialOutcome, recordS2Event, upsertExecutionLiveness } from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { blankSignals, LIVENESS_STALE_MS, type ScriptedTurn } from '@aicaa/rocket-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseArgs } from '../src/args.js';
import { runHost } from '../src/cli.js';
import { createPostgresQueue, type SqlClient } from '../src/pg-queue.js';
import { createMemoryQueue } from '../src/queue.js';
import { runOnDatabase } from '../src/session.js';

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function turn(name: string): ScriptedTurn {
  return {
    action: { type: 'click', target: `#${name}`, arguments: '' },
    signals: { ...blankSignals(), url: 'https://example.test/form', domText: 'ready' },
  };
}

async function recordPrepared(
  db: TestDatabase,
  organizationId: string,
  actionId: string,
  operationKey: string,
  mark: string,
): Promise<void> {
  await recordS2Event(db.prisma, {
    organizationId,
    actionId,
    nonce: `prep${mark}`,
    kind: 'action_prepared',
    actorRole: 'executor',
    digest: sha(`digest-${mark}`),
    bodySha256: sha('body'),
    cookieSha256: sha('cookie'),
    contentType: 'application/json',
    method: 'POST',
    approvalPayload: JSON.stringify({ operationKey }),
    decision: `pre${mark}`,
  });
}

async function recordGate(
  db: TestDatabase,
  organizationId: string,
  actionId: string,
  operationKey: string,
  mark: string,
): Promise<void> {
  const fields = {
    bodySha256: sha('body'),
    cookieSha256: sha('cookie'),
    contentType: 'application/json',
    method: 'POST' as const,
  };
  await recordS2Event(db.prisma, {
    organizationId,
    actionId,
    nonce: `prep${mark}`,
    kind: 'action_prepared',
    actorRole: 'executor',
    digest: sha(`digest-${mark}`),
    ...fields,
    approvalPayload: JSON.stringify({ operationKey }),
    decision: `req${mark}`,
  });
  await recordS2Event(db.prisma, {
    organizationId,
    actionId,
    nonce: `gate${mark}`,
    kind: 'gate_dispatch',
    actorRole: 'gate',
    digest: sha(`gate-${mark}`),
    ...fields,
    decision: 'forward',
  });
}

async function releasedCount(db: TestDatabase, organizationId: string, actionId: string) {
  return db.prisma.coreActionEvent.count({
    where: { organizationId, actionId, kind: 'consequential_outcome', decision: 'released' },
  });
}

describe('durable execution host', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 180_000);

  afterAll(async () => {
    await db.close();
  });

  it('releases prepared-only actions on stop and a later step does not release them again', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgstop${stamp}`;
    const preparedId = randomBytes(8).toString('hex');
    const gatedId = randomBytes(8).toString('hex');
    await recordPrepared(db, org, preparedId, sha(`prep-${stamp}`), `${stamp}p`);
    await recordGate(db, org, gatedId, sha(`gate-${stamp}`), `${stamp}g`);
    const queue = createMemoryQueue();
    await queue.enqueueControl({
      id: `stop${stamp}`,
      organizationId: org,
      kind: 'stop_everything',
      nowMs: 0,
    });
    await queue.enqueue({
      id: `later${stamp}`,
      organizationId: org,
      taskId: 'later',
      capabilityId: 'C1',
      turns: [turn('later')],
      nowMs: 0,
    });
    let now = 0;
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-durable-'));
    const report = await runOnDatabase(db.prisma, {
      organizationId: org,
      queue,
      workerId: `wstop${stamp}`,
      slots: 1,
      root,
      now: () => now,
      drive: async (host) => {
        await host.tick();
        now = LIVENESS_STALE_MS + 5_000;
        await host.tick();
      },
    });
    expect(report.durable).toBe(true);
    expect(report.graceful).toBe(true);
    expect(report.tasks.find((task) => task.id === 'later')).toBeUndefined();
    expect(await readConsequentialOutcome(db.prisma, org, gatedId)).toBe('outcome_uncertain');
    expect(await releasedCount(db, org, gatedId)).toBe(0);
    expect(await releasedCount(db, org, preparedId)).toBe(1);
    expect(await readConsequentialOutcome(db.prisma, org, preparedId)).toBeNull();
  });

  it('records outcome_uncertain when kill lands between dispatch and confirmation', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgkill${stamp}`;
    const operationKey = sha(`kill-${stamp}`);
    const gatedId = randomBytes(8).toString('hex');
    const preparedId = randomBytes(8).toString('hex');
    await recordPrepared(db, org, preparedId, sha(`other-${stamp}`), `${stamp}p`);
    const usage = {
      inputTokens: 8,
      cachedInputTokens: 0,
      outputTokens: 2,
      source: 'provider' as const,
    };
    const queue = createMemoryQueue();
    await queue.enqueue({
      id: `hold${stamp}`,
      organizationId: org,
      taskId: 'holder',
      capabilityId: 'C1',
      operationKey,
      payloadDigest: sha(`payload-a-${stamp}`),
      turns: [
        {
          action: null,
          signals: { ...blankSignals(), url: 'https://example.test/form', domText: 'ready' },
          holdOutstanding: true,
          usage,
          consequential: { key: sha(`payload-a-${stamp}`) },
        },
      ],
      nowMs: 0,
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-kill-'));
    const report = await runOnDatabase(db.prisma, {
      organizationId: org,
      queue,
      workerId: `wkill${stamp}`,
      slots: 1,
      root,
      now: () => 0,
      drive: async (host) => {
        await host.tick();
        await recordGate(db, org, gatedId, operationKey, `${stamp}k`);
        await queue.enqueueControl({
          id: `kill${stamp}`,
          organizationId: org,
          kind: 'kill',
          nowMs: 1,
        });
        await queue.enqueue({
          id: `manual${stamp}`,
          organizationId: org,
          taskId: 'manual',
          capabilityId: 'C1',
          operationKey,
          payloadDigest: sha(`payload-b-${stamp}`),
          turns: [
            {
              action: { type: 'click', target: '#manual', arguments: '' },
              signals: { ...blankSignals(), url: 'https://example.test/form', domText: 'ready' },
              consequential: { key: sha(`payload-b-${stamp}`) },
            },
          ],
          nowMs: 1,
        });
        await host.tick();
        await host.reconcile('holder', 1, usage);
      },
    });
    expect(await readConsequentialOutcome(db.prisma, org, gatedId)).toBe('outcome_uncertain');
    expect(await releasedCount(db, org, gatedId)).toBe(0);
    expect(await releasedCount(db, org, preparedId)).toBe(1);
    expect(report.dispatches).toEqual([{ taskId: 'holder', key: operationKey }]);
    expect(report.tasks.find((task) => task.id === 'manual')?.stopReason).toBe('uncertain_open');
    const rows = await db.prisma.coreUsageRecord.findMany({ where: { organizationId: org } });
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every(
        (row) =>
          row.costAmount === null || (Number.isFinite(row.costAmount) && row.costAmount >= 0),
      ),
    ).toBe(true);
    expect(rows.find((row) => row.kind === 'ai_cost_commitment')?.commitmentState).toBe(
      'uncertain',
    );
    expect(rows.some((row) => row.kind === 'calculated_cost')).toBe(true);
  });

  it('treats a stale host heartbeat as host loss for prepared-only actions', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgloss${stamp}`;
    const workerId = `wloss${stamp}`;
    const preparedId = randomBytes(8).toString('hex');
    const gatedId = randomBytes(8).toString('hex');
    await recordPrepared(db, org, preparedId, sha(`prep-${stamp}`), `${stamp}p`);
    await recordGate(db, org, gatedId, sha(`gate-${stamp}`), `${stamp}g`);
    await upsertExecutionLiveness(db.prisma, {
      workerId,
      recordedAt: new Date(0),
      gracefulStopAt: null,
      slotCount: 2,
      busySlots: 0,
      waitingTasks: 0,
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-loss-'));
    await runOnDatabase(db.prisma, {
      organizationId: org,
      queue: createMemoryQueue(),
      workerId,
      slots: 2,
      root,
      now: () => LIVENESS_STALE_MS + 1,
      once: true,
    });
    expect(await readConsequentialOutcome(db.prisma, org, gatedId)).toBe('outcome_uncertain');
    expect(await releasedCount(db, org, gatedId)).toBe(0);
    expect(await releasedCount(db, org, preparedId)).toBe(1);
  });

  it('claims distinct postgres rows and does not reclaim a running lease', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgq${stamp}`;
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const base = {
      organizationId: org,
      capabilityId: 'C1',
      turns: [turn('q')],
      nowMs: 0,
    };
    await queue.enqueue({ ...base, id: `a${stamp}`, taskId: 'task-a' });
    await queue.enqueue({ ...base, id: `b${stamp}`, taskId: 'task-b' });
    const first = await queue.claim({
      organizationId: org,
      workerId: 'wa',
      limit: 1,
      nowMs: 0,
      leaseMs: 1_000,
    });
    const second = await queue.claim({
      organizationId: org,
      workerId: 'wb',
      limit: 1,
      nowMs: 0,
      leaseMs: 1_000,
    });
    expect(new Set([first[0]?.taskId, second[0]?.taskId])).toEqual(new Set(['task-a', 'task-b']));
    const heldId = first[0]?.id;
    if (!heldId) throw new Error('claim');
    await queue.markRunning(heldId, 'wa', 0, 1_000);
    await queue.heartbeat({
      workerId: 'wa',
      nowMs: 0,
      leaseMs: 1_000,
      gracefulStopAtMs: null,
      slotCount: 2,
      busySlots: 1,
      waitingTasks: 0,
    });
    const blocked = await queue.claim({
      organizationId: org,
      workerId: 'wc',
      limit: 1,
      nowMs: 5_000,
      leaseMs: 1_000,
    });
    expect(blocked.map((row) => row.taskId)).toEqual(['task-b']);
    const lost = await queue.sweepLost(LIVENESS_STALE_MS + 1);
    expect(lost).toContain('task-a');
    expect(await queue.getByTaskId(org, 'task-a')).toMatchObject({ status: 'interrupted' });

    await queue.enqueue({ ...base, id: `c${stamp}`, taskId: 'task-c', nowMs: 10 });
    await queue.claim({
      organizationId: org,
      workerId: 'wd',
      limit: 1,
      nowMs: 10,
      leaseMs: 1_000,
    });
    const reclaimed = await queue.claim({
      organizationId: org,
      workerId: 'we',
      limit: 1,
      nowMs: 2_000,
      leaseMs: 1_000,
    });
    expect(reclaimed[0]?.taskId).toBe('task-c');
  });

  it('runs the fixture CLI without a database URL', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-fixture-'));
    const report = await runHost(
      parseArgs([
        '--fixture',
        '--once',
        '--slots',
        '2',
        '--root',
        root,
        '--worker-id',
        'fixture-cli',
      ]),
    );
    expect(report.durable).toBe(true);
    expect(report.slots).toBe(2);
    expect(report.launches).toEqual([]);
  }, 180_000);
});
