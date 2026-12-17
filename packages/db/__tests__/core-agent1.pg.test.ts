/**
 * Real PostgreSQL 17 concurrency for WP-AGENT-1 spend.
 * Skipped unless AICAA_PG_CONCURRENCY_URL is a loopback database with migrations applied.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type DbClient } from '../src/index.js';
import { createCoreExecution, createCoreRequest } from '../src/core/core-repository.js';
import {
  closeCancelledRun,
  consumeCoreApproval,
  createCoreApproval,
  reserveCoreSpend,
  settleCoreSpend,
  SPEND_LIMITS_OFF,
} from '../src/core/agent1-repository.js';
import {
  placeConversationHold,
  purgeExpiredConversationText,
  releaseConversationHold,
  verifyConversationPurge,
} from '../src/core/retention.js';

const RAW_URL = process.env.AICAA_PG_CONCURRENCY_URL;

function assertLoopback(raw: string): string {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error(`AICAA_PG_CONCURRENCY_URL must be loopback, got ${url.hostname}.`);
  }
  return raw;
}

describe.skipIf(!RAW_URL)('WP-AGENT-1 spend on real PostgreSQL', () => {
  let url = '';
  const clients: DbClient[] = [];

  beforeAll(() => {
    url = assertLoopback(RAW_URL ?? '');
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  function client(): DbClient {
    const created = createPrismaClient(url);
    clients.push(created);
    return created;
  }

  async function clearCommitments(): Promise<void> {
    const database = new URL(url).pathname.replace(/^\//, '').split('?')[0] ?? '';
    if (database !== 's1_fresh' && database !== 's1_pre') {
      throw new Error(`Refusing to delete commitments in database ${database || 'unknown'}.`);
    }
    const db = client();
    await db.coreUsageRecord.deleteMany({
      where: { kind: { in: ['ai_cost_commitment', 'reservation'] } },
    });
  }

  it.each([
    { candidate: 'postgresql://prisma:prisma@127.0.0.1:5432/prisma', database: 'prisma' },
    { candidate: 'postgresql://prisma:prisma@127.0.0.1:5432/postgres', database: 'postgres' },
    {
      candidate: 'postgresql://prisma:prisma@127.0.0.1:5432/s1_fresh_copy',
      database: 's1_fresh_copy',
    },
    { candidate: 'postgresql://prisma:prisma@127.0.0.1:5432/S1_FRESH', database: 'S1_FRESH' },
    { candidate: 'postgresql://prisma:prisma@127.0.0.1:5432/s1_pre2', database: 's1_pre2' },
    { candidate: 'postgresql://prisma:prisma@127.0.0.1:5432', database: 'unknown' },
  ])('refuses to delete commitments in database $database', async ({ candidate, database }) => {
    const previous = url;
    url = candidate;
    try {
      await expect(clearCommitments()).rejects.toThrow(
        `Refusing to delete commitments in database ${database}.`,
      );
    } finally {
      url = previous;
    }
  });

  it('stops two organizations from jointly exceeding the global monthly ceiling', async () => {
    await clearCommitments();
    const left = client();
    const right = client();
    const stamp = Date.now().toString();
    const make = async (db: DbClient, org: string) => {
      const request = await createCoreRequest(db, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: `synthetic-ai-browse v1; objective ${org}`,
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: `global-${org}-${stamp}`,
      });
      const execution = await createCoreExecution(db, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      return { requestId: request.record.id, executionId: execution.id };
    };
    const seed = await make(left, `org-seed-${stamp}`);
    await left.coreUsageRecord.create({
      data: {
        id: `cu_seed_${stamp}`,
        executionId: seed.executionId,
        organizationId: `org-seed-${stamp}`,
        kind: 'ai_cost_commitment',
        quantity: null,
        unit: 'usd',
        costAmount: 49.6,
        currency: 'USD',
        pricingVersion: 's1-mock',
        measurementClass: 'estimated',
        commitmentState: 'outstanding',
        callSequence: 1,
        callClass: 'planning',
      },
    });
    const a = await make(left, `org-a-${stamp}`);
    const b = await make(right, `org-b-${stamp}`);
    const [first, second] = await Promise.all([
      reserveCoreSpend(left, {
        organizationId: `org-a-${stamp}`,
        requestId: a.requestId,
        executionId: a.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      }),
      reserveCoreSpend(right, {
        organizationId: `org-b-${stamp}`,
        requestId: b.requestId,
        executionId: b.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      }),
    ]);
    const outcomes = [first.outcome, second.outcome].sort();
    expect(outcomes).toEqual(['refused', 'reserved']);
    const refused = first.outcome === 'refused' ? first : second;
    expect(refused).toMatchObject({ outcome: 'refused', reason: 'global_month' });
  });

  it('does not let two calls on one task exceed the task ceiling', async () => {
    await clearCommitments();
    const db = client();
    const stamp = `task-${Date.now()}`;
    const request = await createCoreRequest(db, {
      organizationId: 'org-task',
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'synthetic-ai-browse v1; objective task',
      workflowId: 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: stamp,
    });
    const execution = await createCoreExecution(db, {
      requestId: request.record.id,
      organizationId: 'org-task',
      method: 'browser-ai',
      engine: 'mock-planner',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
    });
    const other = client();
    const [first, second] = await Promise.all([
      reserveCoreSpend(db, {
        organizationId: 'org-task',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.4,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      }),
      reserveCoreSpend(other, {
        organizationId: 'org-task',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 2,
        callClass: 'retry',
        reservationUsd: 0.4,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['refused', 'reserved']);
  });

  it('stops two tasks in one organization from jointly exceeding the monthly ceiling', async () => {
    await clearCommitments();
    const db = client();
    const stamp = `org-${Date.now()}`;
    const org = `org-month-${stamp}`;
    const make = async (key: string) => {
      const request = await createCoreRequest(db, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective org',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: `${stamp}-${key}`,
      });
      const execution = await createCoreExecution(db, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      return { requestId: request.record.id, executionId: execution.id };
    };
    const seed = await make('seed');
    await db.coreUsageRecord.create({
      data: {
        id: `cu_org_${stamp}`,
        executionId: seed.executionId,
        organizationId: org,
        kind: 'ai_cost_commitment',
        quantity: null,
        unit: 'usd',
        costAmount: 49.6,
        currency: 'USD',
        pricingVersion: 's1-mock',
        measurementClass: 'estimated',
        commitmentState: 'outstanding',
        callSequence: 1,
        callClass: 'planning',
      },
    });
    const a = await make('a');
    const b = await make('b');
    const other = client();
    const [first, second] = await Promise.all([
      reserveCoreSpend(db, {
        organizationId: org,
        requestId: a.requestId,
        executionId: a.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      }),
      reserveCoreSpend(other, {
        organizationId: org,
        requestId: b.requestId,
        executionId: b.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['refused', 'reserved']);
    const refused = first.outcome === 'refused' ? first : second;
    expect(refused).toMatchObject({ outcome: 'refused', reason: 'organization_month' });
  });

  it('applies a low per-task cap and a higher monthly cap independently (activation: task 2.40, month 40)', async () => {
    await clearCommitments();
    const db = client();
    const stamp = `split-${Date.now()}`;
    const org = `org-split-${stamp}`;
    const limits = { taskLimitUsd: 2.4, monthLimitUsd: 40 };
    const make = async (key: string) => {
      const request = await createCoreRequest(db, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective split',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: `${stamp}-${key}`,
      });
      const execution = await createCoreExecution(db, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      return { requestId: request.record.id, executionId: execution.id };
    };
    const seedCommitment = async (key: string, amount: number) => {
      const seeded = await make(key);
      await db.coreUsageRecord.create({
        data: {
          id: `cu_split_${stamp}_${key}`,
          executionId: seeded.executionId,
          organizationId: org,
          kind: 'ai_cost_commitment',
          quantity: null,
          unit: 'usd',
          costAmount: amount,
          currency: 'USD',
          pricingVersion: 's1-mock',
          measurementClass: 'estimated',
          commitmentState: 'outstanding',
          callSequence: 1,
          callClass: 'planning',
        },
      });
    };
    // One call above the per-task cap is refused even though the month has room.
    const big = await make('big');
    const overTask = await reserveCoreSpend(db, {
      organizationId: org,
      requestId: big.requestId,
      executionId: big.executionId,
      callSequence: 1,
      callClass: 'planning',
      reservationUsd: 2.5,
      pricingVersion: 's1-mock',
      limits,
    });
    expect(overTask).toMatchObject({ outcome: 'refused', reason: 'task' });
    // Separate tasks under the per-task cap are allowed while the month total is under 40.
    await seedCommitment('seed-a', 30);
    const ok = await make('ok');
    const withinMonth = await reserveCoreSpend(db, {
      organizationId: org,
      requestId: ok.requestId,
      executionId: ok.executionId,
      callSequence: 1,
      callClass: 'planning',
      reservationUsd: 2.0,
      pricingVersion: 's1-mock',
      limits,
    });
    expect(withinMonth.outcome).toBe('reserved');
    // The monthly cap still binds across tasks: 38.4 + 2.0 would pass 40.
    await seedCommitment('seed-b', 6.4);
    const late = await make('late');
    const overMonth = await reserveCoreSpend(db, {
      organizationId: org,
      requestId: late.requestId,
      executionId: late.executionId,
      callSequence: 1,
      callClass: 'planning',
      reservationUsd: 2.0,
      pricingVersion: 's1-mock',
      limits,
    });
    expect(overMonth).toMatchObject({ outcome: 'refused', reason: 'organization_month' });
  });

  it('counts a settled actual, not its reservation, when two calls race near the month ceiling', async () => {
    await clearCommitments();
    const db = client();
    const stamp = `settled-${Date.now()}`;
    const org = `org-${stamp}`;
    const limits = { taskLimitUsd: null, monthLimitUsd: 1 };
    const make = async (key: string) => {
      const request = await createCoreRequest(db, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; objective settled',
        workflowId: 'step6.readonly',
        workflowVersion: '1',
        idempotencyKey: `${stamp}-${key}`,
      });
      const execution = await createCoreExecution(db, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'execution-host',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      return { requestId: request.record.id, executionId: execution.id };
    };
    const seed = await make('seed');
    const seeded = await reserveCoreSpend(db, {
      organizationId: org,
      requestId: seed.requestId,
      executionId: seed.executionId,
      callSequence: 1,
      callClass: 'planning',
      reservationUsd: 0.9,
      pricingVersion: 's1-mock',
      limits,
    });
    expect(seeded.outcome).toBe('reserved');
    await settleCoreSpend(db, {
      organizationId: org,
      executionId: seed.executionId,
      callSequence: 1,
      usage: {
        inputTokens: 10,
        outputTokens: 1,
        calculatedUsd: 0.6,
        pricingVersion: 's1-mock',
        source: 'provider',
      },
    });
    // 0.6 actual leaves 0.4: one 0.3 call fits, two do not. The 0.9 reservation left none.
    const a = await make('a');
    const b = await make('b');
    const other = client();
    const [first, second] = await Promise.all([
      reserveCoreSpend(db, {
        organizationId: org,
        requestId: a.requestId,
        executionId: a.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
        limits,
      }),
      reserveCoreSpend(other, {
        organizationId: org,
        requestId: b.requestId,
        executionId: b.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
        limits,
      }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['refused', 'reserved']);
    const refused = first.outcome === 'refused' ? first : second;
    expect(refused).toMatchObject({ outcome: 'refused', reason: 'organization_month' });
  });

  it('runs audited holds and a verifiable purge, callable only by the table owner', async () => {
    const db = client();
    const stamp = `retention-${Date.now()}`;
    const org = `org-${stamp}`;
    const make = async (key: string) => {
      const request = await createCoreRequest(db, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; ask 00; chars 1',
        workflowId: 'step6.readonly',
        workflowVersion: '1',
        idempotencyKey: `${stamp}-${key}`,
      });
      const id = request.record.id;
      await db.$executeRawUnsafe(
        `UPDATE "core_request" SET "status" = 'completed', "created_at" = now() - interval '100 days' WHERE "id" = $1`,
        id,
      );
      await db.$executeRawUnsafe(
        `INSERT INTO "execution_task_queue" ("id", "organization_id", "task_id", "capability_id", "turns", "status", "updated_at")
         VALUES ($1, $2, $3, 'step6.readonly', '[{"signals":{"domText":"raw"}}]'::jsonb, 'done', now())`,
        `q6_${id}`,
        org,
        id,
      );
      await db.coreAuditEvent.create({
        data: {
          id: `ca_answer_${id}`,
          organizationId: org,
          actorKind: 'system',
          action: 'step6_answer',
          outcome: 'recorded',
          requestId: id,
          note: 'answer',
        },
      });
      return id;
    };
    const purged = await make('purged');
    const held = await make('held');
    await placeConversationHold(db, {
      organizationId: org,
      requestId: held,
      reason: 'legal',
      placedBy: 'records-officer',
    });
    const run = await purgeExpiredConversationText(db, { organizationId: org, ranBy: 'operator' });
    expect(run).toMatchObject({ queueRowsRedacted: 1, answersRedacted: 1 });
    expect(
      await verifyConversationPurge(db, { organizationId: org, auditEventId: run.auditEventId }),
    ).toEqual({ ok: true, problems: [], requestIds: [purged] });
    const kept = await db.coreAuditEvent.findFirstOrThrow({
      where: { requestId: held, action: 'step6_answer' },
    });
    expect(kept.note).toBe('answer');
    expect(
      (
        await releaseConversationHold(db, {
          organizationId: org,
          requestId: held,
          releasedBy: 'counsel',
        })
      ).released,
    ).toBe(true);
    const grants = await db.$queryRawUnsafe<Array<{ role: string; can: boolean }>>(
      `SELECT r.rolname AS role,
              has_function_privilege(r.rolname, '"core_purge_expired_conversation_text"(varchar, varchar, integer)', 'EXECUTE') AS can
       FROM pg_roles AS r WHERE r.rolname IN ('rocket_runner')`,
    );
    for (const grant of grants) expect(grant).toEqual({ role: grant.role, can: false });
  });

  it('serializes a hold and a purge in the same organization (review F2)', async () => {
    const db = client();
    const holder = client();
    const watcher = client();
    const stamp = `serialize-${Date.now()}`;
    const org = `org-${stamp}`;
    const make = async (key: string) => {
      const request = await createCoreRequest(db, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; ask 00; chars 1',
        workflowId: 'step6.readonly',
        workflowVersion: '1',
        idempotencyKey: `${stamp}-${key}`,
      });
      const id = request.record.id;
      await db.$executeRawUnsafe(
        `UPDATE "core_request" SET "status" = 'completed', "created_at" = now() - interval '100 days' WHERE "id" = $1`,
        id,
      );
      await db.coreAuditEvent.create({
        data: {
          id: `ca_answer_${id}`,
          organizationId: org,
          actorKind: 'system',
          action: 'step6_answer',
          outcome: 'recorded',
          requestId: id,
          note: 'answer',
        },
      });
      return id;
    };
    const waitingOnLock = async (): Promise<boolean> => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const rows = await watcher.$queryRawUnsafe<Array<{ n: number }>>(
          `SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND (query LIKE '%retention%' OR query LIKE '%purge%')`,
        );
        if ((rows[0]?.n ?? 0) > 0) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    };

    // 1. A hold is placed but not yet committed when the purge starts: the purge
    //    waits for it and then sees it, so the held text is kept.
    const first = await make('hold-first');
    let releaseHold: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    let holdPlaced: () => void = () => undefined;
    const placed = new Promise<void>((resolve) => {
      holdPlaced = resolve;
    });
    const holdTx = holder.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          "SELECT core_place_retention_hold($1, $2, 'legal', 'records-officer')",
          org,
          first,
        );
        holdPlaced();
        await gate;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    await placed;
    let purgeDone = false;
    const purge = purgeExpiredConversationText(db, { organizationId: org, ranBy: 'operator' }).then(
      (result) => {
        purgeDone = true;
        return result;
      },
    );
    expect(await waitingOnLock()).toBe(true);
    expect(purgeDone).toBe(false);
    releaseHold();
    await holdTx;
    const run = await purge;
    expect(run).toMatchObject({ queueRowsRedacted: 0, answersRedacted: 0 });
    const kept = await db.coreAuditEvent.findFirstOrThrow({
      where: { requestId: first, action: 'step6_answer' },
    });
    expect(kept.note).toBe('answer');

    // 2. A purge holds the lock when a hold is requested: the hold waits, and
    //    its server time is after the run, so the run still verifies.
    const second = await make('purge-first');
    let releasePurge: () => void = () => undefined;
    const purgeGate = new Promise<void>((resolve) => {
      releasePurge = resolve;
    });
    let purged: () => void = () => undefined;
    const purgeRan = new Promise<void>((resolve) => {
      purged = resolve;
    });
    let runId = '';
    const purgeTx = holder.$transaction(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<Array<{ audit_event_id: string }>>(
          "SELECT * FROM core_purge_expired_conversation_text($1, 'operator', 500)",
          org,
        );
        runId = rows[0]?.audit_event_id ?? '';
        purged();
        await purgeGate;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    await purgeRan;
    let holdDone = false;
    const hold = placeConversationHold(db, {
      organizationId: org,
      requestId: second,
      reason: 'legal',
      placedBy: 'records-officer',
    }).then((result) => {
      holdDone = true;
      return result;
    });
    expect(await waitingOnLock()).toBe(true);
    expect(holdDone).toBe(false);
    releasePurge();
    await purgeTx;
    await hold;
    const event = await db.coreAuditEvent.findUniqueOrThrow({ where: { id: runId } });
    const holdRow = await db.coreRetentionHold.findUniqueOrThrow({
      where: { organizationId_requestId: { organizationId: org, requestId: second } },
    });
    expect(holdRow.placedAt.getTime()).toBeGreaterThanOrEqual(event.recordedAt.getTime());
    expect(await verifyConversationPurge(db, { organizationId: org, auditEventId: runId })).toEqual(
      {
        ok: true,
        problems: [],
        requestIds: [second],
      },
    );
  });

  it('settles one commitment once when two settlements race', async () => {
    await clearCommitments();
    const db = client();
    const stamp = `settle-${Date.now()}`;
    const request = await createCoreRequest(db, {
      organizationId: 'org-settle',
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'synthetic-ai-browse v1; objective settle',
      workflowId: 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: stamp,
    });
    const execution = await createCoreExecution(db, {
      requestId: request.record.id,
      organizationId: 'org-settle',
      method: 'browser-ai',
      engine: 'mock-planner',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
    });
    await reserveCoreSpend(db, {
      organizationId: 'org-settle',
      requestId: request.record.id,
      executionId: execution.id,
      callSequence: 1,
      callClass: 'planning',
      reservationUsd: 0.1,
      pricingVersion: 's1-mock',
      limits: SPEND_LIMITS_OFF,
    });
    const usage = {
      inputTokens: 3,
      outputTokens: 1,
      calculatedUsd: 0.01,
      pricingVersion: 's1-mock',
      source: 'estimated' as const,
    };
    const other = client();
    const [first, second] = await Promise.all([
      settleCoreSpend(db, {
        organizationId: 'org-settle',
        executionId: execution.id,
        callSequence: 1,
        usage,
      }),
      settleCoreSpend(other, {
        organizationId: 'org-settle',
        executionId: execution.id,
        callSequence: 1,
        usage,
      }),
    ]);
    expect([first.transitioned, second.transitioned].sort()).toEqual([false, true]);
    const tokens = await db.coreUsageRecord.count({
      where: { executionId: execution.id, kind: 'input_tokens' },
    });
    expect(tokens).toBe(1);
    const commitment = await db.coreUsageRecord.findFirst({
      where: { executionId: execution.id, kind: 'ai_cost_commitment' },
    });
    expect(commitment?.measurementClass).toBe('estimated');
    expect(commitment?.costAmount).toBe(0.01);
    const reservations = await db.coreUsageRecord.count({
      where: { executionId: execution.id, kind: 'reservation' },
    });
    expect(reservations).toBe(1);
    const reservation = await db.coreUsageRecord.findFirst({
      where: { executionId: execution.id, kind: 'reservation' },
    });
    expect(reservation?.costAmount).toBe(0.1);
    expect(
      await db.coreUsageRecord.count({
        where: { executionId: execution.id, kind: 'calculated_cost' },
      }),
    ).toBe(0);
  });

  it('lets only one confirm consume an approval', async () => {
    await clearCommitments();
    const db = client();
    const stamp = `consume-${Date.now()}`;
    const request = await createCoreRequest(db, {
      organizationId: 'org-consume',
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'synthetic-ai-browse v1; objective consume',
      workflowId: 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: stamp,
    });
    await db.coreRequest.update({
      where: { id: request.record.id },
      data: { status: 'awaiting_approval' },
    });
    const execution = await createCoreExecution(db, {
      requestId: request.record.id,
      organizationId: 'org-consume',
      method: 'browser-ai',
      engine: 'mock-planner',
      status: 'awaiting_approval',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
    });
    const approval = await createCoreApproval(db, {
      organizationId: 'org-consume',
      requestId: request.record.id,
      executionId: execution.id,
      stepIndex: 1,
      actorId: 'owner',
      actionHash: 'hash',
      permissionsHash: 'perm',
      actionType: 'click',
      targetOrigin: 'http://127.0.0.1:9',
      targetPath: '/form',
      selector: '#submit',
      elementIdentity: 'submit-1',
      accessibleName: 'Submit',
      formAction: null,
      formMethod: null,
      payloadHash: 'abc',
      summary: 'click',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const other = client();
    const input = {
      organizationId: 'org-consume',
      approvalId: approval.id,
      actorId: 'owner',
      actionHash: 'hash',
      now: new Date(),
      leaseId: '',
    };
    const [first, second] = await Promise.all([
      consumeCoreApproval(db, { ...input, leaseId: 'lease-a' }),
      consumeCoreApproval(other, { ...input, leaseId: 'lease-b' }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['conflict', 'consumed']);
  });

  it('does not cancel the execution when the request changes before the cancel write', async () => {
    const db = client();
    const other = client();
    const stamp = `close-${Date.now()}`;
    const request = await createCoreRequest(db, {
      organizationId: 'org-close',
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'synthetic-ai-browse v1; objective close',
      workflowId: 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: stamp,
    });
    await db.coreRequest.update({
      where: { id: request.record.id },
      data: { status: 'awaiting_approval' },
    });
    const execution = await createCoreExecution(db, {
      requestId: request.record.id,
      organizationId: 'org-close',
      method: 'browser-ai',
      engine: 'mock-planner',
      status: 'awaiting_approval',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
    });
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      holding = resolve;
    });
    const lock = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM core_request WHERE id = ${request.record.id} FOR UPDATE`;
      await tx.coreRequest.update({
        where: { id: request.record.id },
        data: { status: 'running' },
      });
      holding();
      await released;
    });
    await held;
    const closedPromise = closeCancelledRun(other, {
      organizationId: 'org-close',
      requestId: request.record.id,
      now: new Date(),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    const closed = await closedPromise;
    await lock;
    expect(closed.closed).toBe(false);
    const storedRequest = await other.coreRequest.findFirst({ where: { id: request.record.id } });
    const storedExecution = await other.coreExecution.findFirst({ where: { id: execution.id } });
    expect(storedRequest?.status).toBe('running');
    expect(storedExecution?.status).toBe('awaiting_approval');
  });
});
