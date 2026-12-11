/**
 * Two real PostgreSQL sessions racing SKIP LOCKED.
 * Skipped unless AICAA_PG_CONCURRENCY_URL is a loopback database with migrations applied.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { createPrismaClient, type DbClient } from '@aicaa/db';

import { createPostgresQueue, type SqlClient } from '../src/pg-queue.js';

const RAW_URL = process.env.AICAA_PG_CONCURRENCY_URL;

function assertLoopback(raw: string): string {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error('AICAA_PG_CONCURRENCY_URL must be loopback.');
  }
  return raw;
}

describe.skipIf(!RAW_URL)('execution queue SKIP LOCKED on PostgreSQL', () => {
  const clients: DbClient[] = [];

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  it('a second connection skips the row the first connection holds', async () => {
    const url = assertLoopback(RAW_URL ?? '');
    const holder = createPrismaClient(url);
    const claimer = createPrismaClient(url);
    clients.push(holder, claimer);
    const stamp = `skip${Date.now().toString(36)}`;
    const org = `org${stamp}`.slice(0, 64);
    const queue = createPostgresQueue(claimer as unknown as SqlClient);
    await holder.$executeRawUnsafe(
      `INSERT INTO execution_task_queue (
         id, organization_id, task_id, capability_id, turns, status, updated_at
       ) VALUES
         ($1, $3, 'task-a', 'C1', '[]'::jsonb, 'queued', CURRENT_TIMESTAMP),
         ($2, $3, 'task-b', 'C1', '[]'::jsonb, 'queued', CURRENT_TIMESTAMP)`,
      `a${stamp}`.slice(0, 64),
      `b${stamp}`.slice(0, 64),
      org,
    );
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      holding = resolve;
    });
    const lock = holder.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        `SELECT id FROM execution_task_queue WHERE id = $1 FOR UPDATE`,
        `a${stamp}`.slice(0, 64),
      );
      holding();
      await released;
    });
    await held;
    const claimed = await queue.claim({
      organizationId: org,
      workerId: 'other-worker',
      limit: 1,
      nowMs: Date.now(),
      leaseMs: 1_000,
    });
    expect(claimed.map((row) => row.taskId)).toEqual(['task-b']);
    release();
    await lock;
    await holder.$executeRawUnsafe(
      `DELETE FROM execution_task_queue WHERE organization_id = $1`,
      org,
    );
  });
});
