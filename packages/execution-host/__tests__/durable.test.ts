import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createCoreExecution,
  createCoreRequest,
  readConsequentialOutcome,
  recordS2Event,
  getExecutionLiveness,
  upsertExecutionLiveness,
} from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { blankSignals, LIVENESS_STALE_MS, type ScriptedTurn } from '@aicaa/rocket-core';
import { deriveOperationKey } from '../src/operation-key.js';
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
      guestFirewall: async () => 'present',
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
    const target = `https://10.88.1.1:8443/kill-${stamp}`;
    const operationKey = deriveOperationKey({ method: 'POST', target });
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
      operationKey: sha(`ignored-${stamp}`),
      method: 'POST',
      targetUrl: target,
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
      guestFirewall: async () => 'present',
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
          operationKey: sha(`also-ignored-${stamp}`),
          method: 'POST',
          targetUrl: target,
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
    expect(report.tasks.find((task) => task.id === 'manual')).toBeUndefined();
    expect(await queue.getByTaskId(org, 'manual')).toMatchObject({ status: 'queued' });
    const rows = await db.prisma.coreUsageRecord.findMany({ where: { organizationId: org } });
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every(
        (row) =>
          row.costAmount === null || (Number.isFinite(row.costAmount) && row.costAmount >= 0),
      ),
    ).toBe(true);
    const commitment = rows.find((row) => row.kind === 'ai_cost_commitment');
    expect(commitment?.commitmentState).toBe('uncertain');
    expect(commitment?.measurementClass).toBe('calculated');
    expect(commitment?.costAmount).toBeCloseTo(0.000036);
    const reservation = rows.find((row) => row.kind === 'reservation');
    expect(reservation?.commitmentState).toBe('uncertain');
    expect(reservation?.costAmount).toBeCloseTo(0.001);
    expect(rows.some((row) => row.kind === 'calculated_cost')).toBe(false);
    expect(rows.find((row) => row.kind === 'cached_input_tokens')?.quantity).toBe(0);
    expect(rows.find((row) => row.kind === 'uncached_input_tokens')?.quantity).toBe(8);
    expect(rows.some((row) => row.kind === 'provider_reported_cost')).toBe(false);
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
      guestFirewall: async () => 'present',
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

  it('enqueues cancel, approve, and redirect beside the task and runs them', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgctl${stamp}`;
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-ctl-'));
    const target = `https://10.88.1.1:8443/form-${stamp}`;
    const now = Date.now();
    const task = {
      organizationId: org,
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: target,
      turns: [
        {
          action: { type: 'click', target: '#go', arguments: '' },
          signals: turn('hold').signals,
          consequential: { key: 'ignored-hex' },
        },
        { action: null, signals: turn('wait').signals, approval: true },
        turn('later'),
        turn('tail'),
      ],
      nowMs: now,
    };
    await queue.enqueue({ ...task, id: `task${stamp}`, taskId: 'job' });
    await expect(
      queue.enqueue({ ...task, id: `dup${stamp}`, taskId: 'job', nowMs: now + 1 }),
    ).rejects.toThrow();
    const request = await createCoreRequest(db.prisma, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'execution-host approval',
      workflowId: 'C1',
      workflowVersion: '1',
      idempotencyKey: `apr-${stamp}`,
    });
    const execution = await createCoreExecution(db.prisma, {
      requestId: request.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(now),
    });
    const hex = 'ab'.repeat(32);
    const approval = await db.prisma.coreApproval.create({
      data: {
        id: `cap${stamp}`,
        organizationId: org,
        requestId: request.record.id,
        executionId: execution.id,
        stepIndex: 1,
        actorId: 'owner',
        actionHash: hex,
        permissionsHash: hex,
        actionType: 'click',
        targetOrigin: 'https://10.88.1.1:8443',
        targetPath: `/form-${stamp}`,
        formMethod: 'POST',
        payloadHash: hex,
        summary: 'approve the step',
        decision: 'approved',
        decidedAt: new Date(now),
        consumedAt: new Date(now),
        expiresAt: new Date(now + 60_000),
      },
    });
    const workerId = `wctl${stamp}`;
    const first = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId,
      slots: 1,
      root,
      now: () => now,
      drive: async (host) => {
        await host.tick();
        expect(host.report().tasks.find((row) => row.id === 'job')?.status).toBe('running');
        await queue.enqueueControl({
          id: `red${stamp}`,
          organizationId: org,
          kind: 'redirect',
          taskId: 'job',
          redirectStatus: 302,
          redirectMethod: 'POST',
          redirectUrl: `${target}?x=1`,
          redirectDigest: sha(`other-${stamp}`),
          nowMs: now + 1,
        });
        await host.tick();
        expect(host.report().redirects).toEqual([
          {
            taskId: 'job',
            operationKey: deriveOperationKey({ method: 'POST', target }),
            digest: sha(`other-${stamp}`),
          },
        ]);
        expect(host.report().tasks.find((row) => row.id === 'job')?.status).toBe(
          'awaiting_approval',
        );
        await queue.enqueueControl({
          id: `bare${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'job',
          nowMs: now + 2,
        });
        await host.tick();
        expect(host.report().reasons.job).toBe('approval_unverified');
        expect(host.report().tasks.find((row) => row.id === 'job')?.status).toBe(
          'awaiting_approval',
        );
        await queue.enqueueControl({
          id: `ok${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'job',
          approvalId: approval.id,
          nowMs: now + 3,
        });
        await host.tick();
        expect(host.report().tasks.find((row) => row.id === 'job')?.status).toBe('running');
        await queue.enqueueControl({
          id: `can${stamp}`,
          organizationId: org,
          kind: 'cancel',
          taskId: 'job',
          nowMs: now + 4,
        });
        await host.tick();
      },
    });
    expect(first.tasks.find((row) => row.id === 'job')?.status).toBe('cancelled');
  });

  it('enables deny-by-default row security on every core and execution table', async () => {
    const rows = await db.pglite.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind = 'r'
         AND (c.relname LIKE 'core\\_%' OR c.relname LIKE 'execution\\_%')`,
    );
    const names = rows.rows.map((row) => row.relname);
    for (const name of [
      'core_request',
      'core_execution',
      'core_usage_record',
      'core_audit_event',
      'core_approval',
      'core_action_event',
      'execution_host_liveness',
      'execution_task_run',
      'execution_task_queue',
      'execution_org_stop',
    ]) {
      expect(names).toContain(name);
    }
    expect(rows.rows.every((row) => row.relrowsecurity)).toBe(true);
    // rocket_runner reads the queue and changes lease columns only. The server enqueues.
    const grant = await db.pglite.query<{ reads: boolean; inserts: boolean; deletes: boolean }>(
      `SELECT has_table_privilege('rocket_runner', 'execution_task_queue', 'SELECT') AS reads,
              has_table_privilege('rocket_runner', 'execution_task_queue', 'INSERT') AS inserts,
              has_table_privilege('rocket_runner', 'execution_task_queue', 'DELETE') AS deletes`,
    );
    expect(grant.rows[0]).toEqual({ reads: true, inserts: false, deletes: false });
  });

  it('interrupts this worker stale running rows on startup and does not dispatch them', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgstale${stamp}`;
    const workerId = `wstale${stamp}`;
    const gatedId = randomBytes(8).toString('hex');
    const operationKey = deriveOperationKey({
      method: 'POST',
      target: `https://10.88.1.1:8443/stale-${stamp}`,
    });
    await recordGate(db, org, gatedId, operationKey, `${stamp}g`);
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    await queue.enqueue({
      id: `stale${stamp}`,
      organizationId: org,
      taskId: 'stale',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: `https://10.88.1.1:8443/stale-${stamp}`,
      turns: [turn('a'), turn('b')],
      nowMs: 0,
    });
    const claimed = await queue.claim({
      organizationId: org,
      workerId,
      limit: 1,
      nowMs: 0,
      leaseMs: 1_000,
    });
    await queue.markRunning(claimed[0]?.id ?? '', workerId, 0, 1_000);
    await upsertExecutionLiveness(db.prisma, {
      workerId,
      recordedAt: new Date(0),
      gracefulStopAt: null,
      slotCount: 1,
      busySlots: 1,
      waitingTasks: 0,
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-stale-'));
    const report = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId,
      slots: 1,
      root,
      now: () => LIVENESS_STALE_MS + 1,
      once: true,
    });
    expect(await queue.getByTaskId(org, 'stale')).toMatchObject({ status: 'interrupted' });
    expect(report.dispatches).toEqual([]);
    expect(await readConsequentialOutcome(db.prisma, org, gatedId)).toBe('outcome_uncertain');
  });

  it('does not share one PGlite database across two clients, so SKIP LOCKED is not raced here', async () => {
    const other = await createTestDatabase();
    try {
      await db.pglite.exec('CREATE TABLE pglite_session_probe (id int)');
      const seen = await other.pglite.query<{ name: string | null }>(
        `SELECT to_regclass('public.pglite_session_probe') AS name`,
      );
      expect(seen.rows[0]?.name).toBeNull();
    } finally {
      await other.close();
    }
  });

  it('refuses a pending, mismatched, expired, or reused approval and advances only the matching task', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgapr${stamp}`;
    const now = 1_700_000_000_000;
    const targetA = `https://10.88.1.1:8443/a-${stamp}`;
    const targetB = `https://10.88.1.1:8443/b-${stamp}`;
    const request = await createCoreRequest(db.prisma, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'execution-host approval binding',
      workflowId: 'C1',
      workflowVersion: '1',
      idempotencyKey: `bind-${stamp}`,
    });
    const execution = await createCoreExecution(db.prisma, {
      requestId: request.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(now),
    });
    const hex = 'cd'.repeat(32);
    const base = {
      organizationId: org,
      requestId: request.record.id,
      executionId: execution.id,
      stepIndex: 0,
      actorId: 'owner',
      actionHash: hex,
      permissionsHash: hex,
      actionType: 'submit',
      targetOrigin: 'https://10.88.1.1:8443',
      payloadHash: hex,
      summary: 'owner decided',
      formMethod: 'POST',
    };
    const decided = await db.prisma.coreApproval.create({
      data: {
        ...base,
        id: `capok${stamp}`,
        targetPath: `/a-${stamp}`,
        decision: 'approved',
        decidedAt: new Date(now),
        consumedAt: new Date(now),
        expiresAt: new Date(now + 60_000),
      },
    });
    const pending = await db.prisma.coreApproval.create({
      data: {
        ...base,
        id: `capnd${stamp}`,
        targetPath: `/a-${stamp}`,
        decision: 'pending',
        expiresAt: new Date(now + 60_000),
      },
    });
    const expired = await db.prisma.coreApproval.create({
      data: {
        ...base,
        id: `capex${stamp}`,
        targetPath: `/a-${stamp}`,
        decision: 'approved',
        decidedAt: new Date(now - 120_000),
        consumedAt: new Date(now - 120_000),
        expiresAt: new Date(now - 1_000),
      },
    });
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const turns = [{ action: null, signals: turn('wait').signals, approval: true }, turn('go')];
    await queue.enqueue({
      id: `ta${stamp}`,
      organizationId: org,
      taskId: 'task-a',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: targetA,
      turns,
      nowMs: now,
    });
    await queue.enqueue({
      id: `tb${stamp}`,
      organizationId: org,
      taskId: 'task-b',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: targetB,
      turns,
      nowMs: now,
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-apr-'));
    const report = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId: `wapr${stamp}`,
      slots: 3,
      root,
      now: () => now,
      drive: async (host) => {
        await host.tick();
        await queue.enqueueControl({
          id: `p${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'task-a',
          approvalId: pending.id,
          nowMs: now,
        });
        await host.tick();
        expect(host.report().reasons['task-a']).toBe('approval_unverified');
        expect(host.report().tasks.find((row) => row.id === 'task-a')?.status).toBe(
          'awaiting_approval',
        );
        await queue.enqueue({
          id: `td${stamp}`,
          organizationId: org,
          taskId: 'task-d',
          capabilityId: 'C1',
          method: 'POST',
          targetUrl: targetA,
          turns,
          nowMs: now,
        });
        await host.tick();
        await queue.enqueueControl({
          id: `e${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'task-d',
          approvalId: expired.id,
          nowMs: now,
        });
        await host.tick();
        expect(host.report().reasons['task-d']).toBe('expired');
        expect(host.report().tasks.find((row) => row.id === 'task-d')?.status).toBe(
          'awaiting_approval',
        );
        await queue.enqueueControl({
          id: `mm${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'task-b',
          approvalId: decided.id,
          nowMs: now,
        });
        await host.tick();
        expect(host.report().reasons['task-b']).toBe('approval_mismatch');
        expect(host.report().tasks.find((row) => row.id === 'task-b')?.status).toBe(
          'awaiting_approval',
        );
        await queue.enqueueControl({
          id: `ok${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'task-a',
          approvalId: decided.id,
          nowMs: now,
        });
        await host.tick();
        expect(host.report().tasks.find((row) => row.id === 'task-a')?.status).toBe('completed');
        await queue.enqueue({
          id: `tc${stamp}`,
          organizationId: org,
          taskId: 'task-c',
          capabilityId: 'C1',
          method: 'POST',
          targetUrl: targetA,
          turns,
          nowMs: now,
        });
        await host.tick();
        await queue.enqueueControl({
          id: `re${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'task-c',
          approvalId: decided.id,
          nowMs: now,
        });
        await host.tick();
        expect(host.report().reasons['task-c']).toBe('approval_reused');
        expect(host.report().tasks.find((row) => row.id === 'task-c')?.status).toBe(
          'awaiting_approval',
        );
      },
    });
    expect(report.tasks.find((row) => row.id === 'task-a')?.status).toBe('completed');
    expect(report.tasks.find((row) => row.id === 'task-b')?.status).toBe('awaiting_approval');
    const stored = await db.prisma.coreApproval.findFirst({ where: { id: decided.id } });
    expect(stored?.hostClaimedTaskId).toBe('task-a');
  });

  it('keeps stop, kill, and shutdown from claiming work until the owner deletes the latch', async () => {
    const cases = ['stop_everything', 'kill', 'shutdown'] as const;
    for (const reason of cases) {
      const stamp = randomBytes(4).toString('hex');
      const org = `org${reason.slice(0, 4)}${stamp}`;
      const workerA = `wa${reason.slice(0, 3)}${stamp}`;
      const workerB = `wb${reason.slice(0, 3)}${stamp}`;
      const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
      const root = mkdtempSync(path.join(tmpdir(), 'rocket-latch-'));
      const target = `https://10.88.1.1:8443/${reason}-${stamp}`;
      await runOnDatabase(db.prisma, {
        guestFirewall: async () => 'present',
        organizationId: org,
        queue,
        workerId: workerA,
        slots: 1,
        root,
        now: () => 1,
        drive: async (host) => {
          if (reason === 'shutdown') {
            await host.shutdown(1);
            return;
          }
          await queue.enqueueControl({
            id: `c${reason.slice(0, 3)}${stamp}`,
            organizationId: org,
            kind: reason,
            nowMs: 1,
          });
          await host.tick();
        },
      });
      const latched = await db.prisma.$queryRawUnsafe<Array<{ reason: string }>>(
        `SELECT "reason" FROM "execution_org_stop" WHERE "organization_id" = $1`,
        org,
      );
      expect(latched.map((row) => row.reason)).toEqual([reason]);
      if (reason !== 'kill') {
        expect((await getExecutionLiveness(db.prisma, workerA))?.gracefulStopAt).not.toBeNull();
      }
      await queue.enqueue({
        id: `n${reason.slice(0, 3)}${stamp}`,
        organizationId: org,
        taskId: 'next',
        capabilityId: 'C1',
        method: 'POST',
        targetUrl: target,
        turns: [
          {
            action: { type: 'click', target: '#go', arguments: '' },
            signals: { ...blankSignals(), url: target, domText: 'ready' },
            consequential: { key: sha(`next-${stamp}`) },
          },
        ],
        nowMs: 2,
      });
      for (const workerId of [workerA, workerB]) {
        const restarted = await runOnDatabase(db.prisma, {
          guestFirewall: async () => 'present',
          organizationId: org,
          queue,
          workerId,
          slots: 1,
          root,
          now: () => 3,
          once: true,
        });
        expect(restarted.dispatches).toEqual([]);
        expect(restarted.launches).toEqual([]);
        expect(await queue.getByTaskId(org, 'next')).toMatchObject({ status: 'queued' });
      }
      if (reason !== 'kill') {
        const pulse = await getExecutionLiveness(db.prisma, workerA);
        expect(pulse?.gracefulStopAt).not.toBeNull();
      }
      const still = await db.prisma.$queryRawUnsafe<Array<{ reason: string }>>(
        `SELECT "reason" FROM "execution_org_stop" WHERE "organization_id" = $1`,
        org,
      );
      expect(still.map((row) => row.reason)).toEqual([reason]);
      await db.prisma.$executeRawUnsafe(
        `DELETE FROM "execution_org_stop" WHERE "organization_id" = $1`,
        org,
      );
      const resumed = await runOnDatabase(db.prisma, {
        guestFirewall: async () => 'present',
        organizationId: org,
        queue,
        workerId: workerB,
        slots: 1,
        root,
        now: () => 4,
        once: true,
      });
      expect(resumed.dispatches).toEqual([
        { taskId: 'next', key: deriveOperationKey({ method: 'POST', target }) },
      ]);
      expect(resumed.launches.map((launch) => launch.taskId)).toEqual(['next']);
      expect((await queue.getByTaskId(org, 'next'))?.status).not.toBe('queued');
    }
  });

  it('cancels an unclaimed task before any worker can launch it', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgcan${stamp}`;
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-cancel-'));
    const waiterTarget = `https://10.88.1.1:8443/wait-${stamp}`;
    const earlyTarget = `https://10.88.1.1:8443/early-${stamp}`;
    await queue.enqueue({
      id: `hold${stamp}`,
      organizationId: org,
      taskId: 'holder',
      capabilityId: 'C1',
      turns: [
        {
          action: null,
          signals: { ...blankSignals(), url: 'https://example.test/form', domText: 'ready' },
          holdOutstanding: true,
        },
      ],
      nowMs: 0,
    });
    await queue.enqueue({
      id: `early${stamp}`,
      organizationId: org,
      taskId: 'early',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: earlyTarget,
      turns: [
        {
          action: { type: 'click', target: '#early', arguments: '' },
          signals: { ...blankSignals(), url: earlyTarget, domText: 'ready' },
          consequential: { key: sha(`early-${stamp}`) },
        },
      ],
      nowMs: 0,
    });
    await queue.enqueueControl({
      id: `cearly${stamp}`,
      organizationId: org,
      kind: 'cancel',
      taskId: 'early',
      nowMs: 0,
    });
    const workerA = `wca${stamp}`;
    const first = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId: workerA,
      slots: 1,
      root,
      now: () => 1,
      drive: async (host) => {
        await host.tick();
        expect(host.report().reasons.early).toBe('cancelled');
        expect(await queue.getByTaskId(org, 'early')).toMatchObject({ status: 'cancelled' });
        await queue.enqueue({
          id: `wait${stamp}`,
          organizationId: org,
          taskId: 'waiter',
          capabilityId: 'C1',
          method: 'POST',
          targetUrl: waiterTarget,
          turns: [
            {
              action: { type: 'click', target: '#wait', arguments: '' },
              signals: { ...blankSignals(), url: waiterTarget, domText: 'ready' },
              consequential: { key: sha(`wait-${stamp}`) },
            },
          ],
          nowMs: 1,
        });
        await host.tick();
        expect(await queue.getByTaskId(org, 'waiter')).toMatchObject({ status: 'queued' });
        await queue.enqueueControl({
          id: `cwait${stamp}`,
          organizationId: org,
          kind: 'cancel',
          taskId: 'waiter',
          nowMs: 2,
        });
        await host.tick();
        expect(host.report().reasons.waiter).toBe('cancelled');
        await queue.enqueueControl({
          id: `cstop${stamp}`,
          organizationId: org,
          kind: 'stop_everything',
          nowMs: 3,
        });
        await host.tick();
      },
    });
    expect(first.launches.map((launch) => launch.taskId)).toEqual(['holder']);
    expect(first.dispatches.map((note) => note.taskId)).not.toContain('early');
    expect(first.dispatches.map((note) => note.taskId)).not.toContain('waiter');
    expect(await queue.getByTaskId(org, 'waiter')).toMatchObject({ status: 'cancelled' });
    expect(await queue.getByTaskId(org, 'early')).toMatchObject({ status: 'cancelled' });
    await db.prisma.$executeRawUnsafe(
      `DELETE FROM "execution_org_stop" WHERE "organization_id" = $1`,
      org,
    );
    const resumed = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId: `wcb${stamp}`,
      slots: 1,
      root,
      now: () => 4,
      once: true,
    });
    expect(resumed.launches).toEqual([]);
    expect(resumed.dispatches).toEqual([]);
    expect(await queue.getByTaskId(org, 'waiter')).toMatchObject({ status: 'cancelled' });
    expect(await queue.getByTaskId(org, 'early')).toMatchObject({ status: 'cancelled' });
    const claimed = await queue.claim({
      organizationId: org,
      workerId: `wcc${stamp}`,
      limit: 5,
      nowMs: 5,
      leaseMs: 1_000,
    });
    expect(claimed.map((row) => row.taskId)).not.toContain('waiter');
    expect(claimed.map((row) => row.taskId)).not.toContain('early');
  });

  it('cancels a leased task a crashed claimer never started', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orglease${stamp}`;
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const target = `https://10.88.1.1:8443/lease-${stamp}`;
    await queue.enqueue({
      id: `lease${stamp}`,
      organizationId: org,
      taskId: 'leased',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: target,
      turns: [
        {
          action: { type: 'click', target: '#go', arguments: '' },
          signals: { ...blankSignals(), url: target, domText: 'ready' },
          consequential: { key: sha(`lease-${stamp}`) },
        },
      ],
      nowMs: 0,
    });
    const claimed = await queue.claim({
      organizationId: org,
      workerId: `crash${stamp}`,
      limit: 1,
      nowMs: 0,
      leaseMs: 1_000,
    });
    expect(claimed[0]?.taskId).toBe('leased');
    expect(await queue.getByTaskId(org, 'leased')).toMatchObject({ status: 'leased' });
    await queue.enqueueControl({
      id: `clease${stamp}`,
      organizationId: org,
      kind: 'cancel',
      taskId: 'leased',
      nowMs: 5_000,
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-lease-'));
    const report = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId: `wnext${stamp}`,
      slots: 1,
      root,
      now: () => 5_000,
      once: true,
    });
    expect(report.reasons.leased).toBe('cancelled');
    expect(report.launches).toEqual([]);
    expect(report.dispatches).toEqual([]);
    expect(await queue.getByTaskId(org, 'leased')).toMatchObject({ status: 'cancelled' });
    const again = await queue.claim({
      organizationId: org,
      workerId: `w2${stamp}`,
      limit: 1,
      nowMs: 6_000,
      leaseMs: 1_000,
    });
    expect(again).toEqual([]);
  });

  it('still refuses the same worker after the org latch is deleted until graceful_stop_at is cleared', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgboth${stamp}`;
    const workerId = `wboth${stamp}`;
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-both-'));
    const target = `https://10.88.1.1:8443/both-${stamp}`;
    await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId,
      slots: 1,
      root,
      now: () => 1,
      drive: async (host) => {
        await queue.enqueueControl({
          id: `cstop${stamp}`,
          organizationId: org,
          kind: 'stop_everything',
          nowMs: 1,
        });
        await host.tick();
      },
    });
    expect((await getExecutionLiveness(db.prisma, workerId))?.gracefulStopAt).not.toBeNull();
    await db.prisma.$executeRawUnsafe(
      `DELETE FROM "execution_org_stop" WHERE "organization_id" = $1`,
      org,
    );
    await queue.enqueue({
      id: `next${stamp}`,
      organizationId: org,
      taskId: 'next',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: target,
      turns: [
        {
          action: { type: 'click', target: '#go', arguments: '' },
          signals: { ...blankSignals(), url: target, domText: 'ready' },
          consequential: { key: sha(`next-${stamp}`) },
        },
      ],
      nowMs: 2,
    });
    const refused = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId,
      slots: 1,
      root,
      now: () => 3,
      once: true,
    });
    expect(refused.dispatches).toEqual([]);
    expect(refused.launches).toEqual([]);
    expect(await queue.getByTaskId(org, 'next')).toMatchObject({ status: 'queued' });
    expect((await getExecutionLiveness(db.prisma, workerId))?.gracefulStopAt).not.toBeNull();
    await db.prisma.$executeRawUnsafe(
      `UPDATE "execution_host_liveness" SET "graceful_stop_at" = NULL WHERE "worker_id" = $1`,
      workerId,
    );
    const resumed = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId,
      slots: 1,
      root,
      now: () => 4,
      once: true,
    });
    expect(resumed.dispatches).toEqual([
      { taskId: 'next', key: deriveOperationKey({ method: 'POST', target }) },
    ]);
    expect(resumed.launches.map((launch) => launch.taskId)).toEqual(['next']);
    expect((await queue.getByTaskId(org, 'next'))?.status).not.toBe('queued');
  });

  it('an external stop row cancels the in-flight task before approval releases it', async () => {
    const stamp = randomBytes(4).toString('hex');
    const org = `orgext${stamp}`;
    const queue = createPostgresQueue(db.prisma as unknown as SqlClient);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-ext-'));
    const target = `https://10.88.1.1:8443/ext-${stamp}`;
    const now = Date.now();
    await queue.enqueue({
      id: `task${stamp}`,
      organizationId: org,
      taskId: 'waiting',
      capabilityId: 'C1',
      method: 'POST',
      targetUrl: target,
      turns: [
        { action: null, signals: turn('wait').signals, approval: true },
        {
          action: { type: 'click', target: '#send', arguments: '' },
          signals: turn('send').signals,
          consequential: { key: sha(`send-${stamp}`) },
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        },
      ],
      nowMs: now,
    });
    const request = await createCoreRequest(db.prisma, {
      organizationId: org,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'execution-host approval',
      workflowId: 'C1',
      workflowVersion: '1',
      idempotencyKey: `ext-${stamp}`,
    });
    const execution = await createCoreExecution(db.prisma, {
      requestId: request.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(now),
    });
    const hex = 'cd'.repeat(32);
    const approval = await db.prisma.coreApproval.create({
      data: {
        id: `cap${stamp}`,
        organizationId: org,
        requestId: request.record.id,
        executionId: execution.id,
        stepIndex: 1,
        actorId: 'owner',
        actionHash: hex,
        permissionsHash: hex,
        actionType: 'click',
        targetOrigin: 'https://10.88.1.1:8443',
        targetPath: `/ext-${stamp}`,
        formMethod: 'POST',
        payloadHash: hex,
        summary: 'approve the step',
        decision: 'approved',
        decidedAt: new Date(now),
        consumedAt: new Date(now),
        expiresAt: new Date(now + 60_000),
      },
    });
    const report = await runOnDatabase(db.prisma, {
      guestFirewall: async () => 'present',
      organizationId: org,
      queue,
      workerId: `wext${stamp}`,
      slots: 1,
      root,
      now: () => now,
      drive: async (host) => {
        await host.tick();
        expect(host.report().tasks.find((row) => row.id === 'waiting')?.status).toBe(
          'awaiting_approval',
        );
        await db.prisma.$executeRawUnsafe(
          `
          INSERT INTO "execution_org_stop" ("organization_id", "reason", "set_at")
          VALUES ($1, 'stop_everything', $2::timestamptz)
          `,
          org,
          new Date(now + 7_000).toISOString(),
        );
        await queue.enqueueControl({
          id: `apr${stamp}`,
          organizationId: org,
          kind: 'approve',
          taskId: 'waiting',
          approvalId: approval.id,
          nowMs: now + 7_000,
        });
        await host.tick();
      },
    });
    expect(report.dispatches).toEqual([]);
    expect(report.tasks.find((row) => row.id === 'waiting')).toMatchObject({
      status: 'cancelled',
      stopReason: 'stop_everything',
    });
    expect(
      (await db.prisma.coreApproval.findFirst({ where: { id: approval.id } }))?.hostClaimedTaskId,
    ).toBeNull();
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
