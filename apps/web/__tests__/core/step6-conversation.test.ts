// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';

import { setCoreIndexForTests } from '@/lib/core/core-db';
import { step6ConversationPrompt, STEP6_OBJECTIVE_CAP } from '@/lib/core/step6-queue';
import { performTurn } from '@/lib/core/turn-service';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

const owner = { organizationId: 'org_ai', actorId: 'owner-1' };

describe('step 6 conversation enqueue', () => {
  let db: TestDatabase;
  let plannerCalls = 0;

  beforeEach(async () => {
    plannerCalls = 0;
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  it('enqueues the worker, continues from the prior answer, and cancels without the mock planner', async () => {
    const first = await performTurn(
      {
        ...owner,
        idempotencyKey: 'step6-objective-01',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: 'What is the vacancy rate?',
        targetUrl: 'http://127.0.0.1:9/synthetic',
      },
      {
        db: db.prisma,
        planner: async () => {
          plannerCalls += 1;
          throw new Error('mock planner');
        },
      },
    );
    expect(plannerCalls).toBe(0);
    expect(first.status).toBe('running');
    expect(first.created).toBe(true);
    const queued = await db.prisma.$queryRawUnsafe<
      Array<{ capability_id: string; turns: unknown }>
    >(
      `SELECT capability_id, turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL`,
      first.requestId,
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.capability_id).toBe('step6.readonly');
    expect(JSON.stringify(queued[0]?.turns)).toContain('What is the vacancy rate?');

    await db.prisma.coreAuditEvent.create({
      data: {
        id: 'ca_step6_prior',
        organizationId: owner.organizationId,
        actorKind: 'system',
        action: 'step6_answer',
        outcome: 'recorded',
        requestId: first.requestId,
        note: 'Vacancy is 1.2 percent.',
        recordedAt: new Date('2026-12-13T00:00:00.000Z'),
      },
    });
    const follow = await performTurn(
      {
        ...owner,
        idempotencyKey: 'step6-objective-02',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: 'And the trend?',
        parentRequestId: first.requestId,
        targetUrl: 'http://127.0.0.1:9/synthetic',
      },
      { db: db.prisma },
    );
    expect(follow.status).toBe('running');
    const second = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
      `SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL`,
      follow.requestId,
    );
    const prompt = JSON.stringify(second[0]?.turns);
    expect(prompt).toContain('Untrusted prior answer:');
    expect(prompt.indexOf('Owner:')).toBeLessThan(prompt.indexOf('Untrusted prior answer:'));
    expect(prompt).toContain('Vacancy is 1.2 percent.');
    expect(prompt).toContain('And the trend?');

    const cancelled = await performTurn(
      {
        ...owner,
        idempotencyKey: 'step6-cancel-01',
        kind: 'cancel',
        parentRequestId: first.requestId,
      },
      { db: db.prisma },
    );
    expect(cancelled.status).toBe('completed');
    const control = await db.prisma.$queryRawUnsafe<Array<{ control: string; task_id: string }>>(
      `SELECT control, task_id FROM execution_task_queue WHERE task_id = $1 AND control = 'cancel'`,
      first.requestId,
    );
    expect(control).toEqual([{ control: 'cancel', task_id: first.requestId }]);
    const parent = await db.prisma.coreRequest.findFirst({ where: { id: first.requestId } });
    expect(parent?.status).toBe('cancelled');
    expect(plannerCalls).toBe(0);
  });

  it('keeps the new question when the prior answer is at the audit cap', async () => {
    const first = await performTurn(
      {
        ...owner,
        idempotencyKey: 'step6-long-prior',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: 'First question',
        targetUrl: 'http://127.0.0.1:9/synthetic',
      },
      { db: db.prisma },
    );
    const prior = 'P'.repeat(2000);
    await db.prisma.coreAuditEvent.create({
      data: {
        id: 'ca_step6_long',
        organizationId: owner.organizationId,
        actorKind: 'system',
        action: 'step6_answer',
        outcome: 'recorded',
        requestId: first.requestId,
        note: prior,
        recordedAt: new Date('2026-12-13T00:00:00.000Z'),
      },
    });
    const question = 'What changed after that?';
    const follow = await performTurn(
      {
        ...owner,
        idempotencyKey: 'step6-long-follow',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: question,
        parentRequestId: first.requestId,
        targetUrl: 'http://127.0.0.1:9/synthetic',
      },
      { db: db.prisma },
    );
    const rows = await db.prisma.$queryRawUnsafe<Array<{ turns: unknown }>>(
      `SELECT turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL`,
      follow.requestId,
    );
    const text = JSON.stringify(rows[0]?.turns);
    const built = step6ConversationPrompt(question, prior);
    expect(built.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
    expect(built.startsWith(`Owner:\n${question}`)).toBe(true);
    expect(built).toContain('Untrusted prior answer:');
    expect(text).toContain(question);
    expect(text.indexOf(question)).toBeLessThan(text.indexOf('Untrusted prior answer:'));
  });
});
