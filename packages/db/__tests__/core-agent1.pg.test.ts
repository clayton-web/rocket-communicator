/**
 * Real PostgreSQL 17 concurrency for WP-AGENT-1 spend.
 * Skipped unless AICAA_PG_CONCURRENCY_URL is a loopback database with migrations applied.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type DbClient } from '../src/index.js';
import { createCoreExecution, createCoreRequest } from '../src/core/core-repository.js';
import { reserveCoreSpend } from '../src/core/agent1-repository.js';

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
    const db = client();
    await db.coreUsageRecord.deleteMany({ where: { kind: 'ai_cost_commitment' } });
  }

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
      }),
      reserveCoreSpend(right, {
        organizationId: `org-b-${stamp}`,
        requestId: b.requestId,
        executionId: b.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 's1-mock',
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
      }),
      reserveCoreSpend(other, {
        organizationId: 'org-task',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 2,
        callClass: 'retry',
        reservationUsd: 0.4,
        pricingVersion: 's1-mock',
      }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['refused', 'reserved']);
  });
});
