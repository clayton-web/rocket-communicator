// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { LIVENESS_STALE_MS } from '@aicaa/rocket-core';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as state } from '@/app/api/v1/core/state/route';

const owner = {
  ownerId: 'owner-avail',
  organizationId: 'org_avail_1',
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

describe('core state execution availability', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function ask(key: string) {
    const response = await turn(
      post({ idempotencyKey: key, kind: 'ask', message: 'Synthetic availability question' }),
    );
    expect(response.status).toBe(201);
    return (await response.json()) as { requestId: string; status: string };
  }

  async function read(requestId: string) {
    const response = await state(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${requestId}`),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as {
      status: string;
      executionAvailability?: { state: string; title: string; detail: string };
    };
  }

  async function heartbeat(input: {
    workerId: string;
    organizationId: string;
    recordedAt: Date;
    gracefulStopAt?: Date | null;
  }) {
    await db.prisma.executionHostLiveness.create({
      data: {
        workerId: input.workerId,
        organizationId: input.organizationId,
        recordedAt: input.recordedAt,
        gracefulStopAt: input.gracefulStopAt ?? null,
        slotCount: 1,
        busySlots: 0,
        waitingTasks: 1,
      },
    });
  }

  it('reports waiting when the worker heartbeat is stale, without changing the request', async () => {
    const created = await ask('avail-stale-1');
    await heartbeat({
      workerId: 'worker_stale',
      organizationId: owner.organizationId,
      recordedAt: new Date(Date.now() - LIVENESS_STALE_MS - 5_000),
    });
    const body = await read(created.requestId);
    expect(body.status).toBe('running');
    expect(body.executionAvailability).toMatchObject({
      state: 'waiting',
      title: 'Waiting for execution computer',
    });
    const request = await db.prisma.coreRequest.findFirst({ where: { id: created.requestId } });
    expect(request?.status).toBe('running');
    const queue = await db.prisma.executionTaskQueue.findFirst({
      where: { taskId: created.requestId },
    });
    expect(queue?.status).toBe('queued');
  });

  it('reports stopped for an organization stop even if the worker is still heartbeating', async () => {
    const created = await ask('avail-stop-1');
    await heartbeat({
      workerId: 'worker_live',
      organizationId: owner.organizationId,
      recordedAt: new Date(),
    });
    await db.prisma.executionOrgStop.create({
      data: {
        organizationId: owner.organizationId,
        reason: 'stop_everything',
        setAt: new Date(),
      },
    });
    const body = await read(created.requestId);
    expect(body.status).toBe('running');
    expect(body.executionAvailability).toMatchObject({
      state: 'stopped',
      title: 'Execution computer is stopped',
    });
    expect(await db.prisma.executionOrgStop.count()).toBe(1);
  });

  it('does not use another organization heartbeat, and omits availability when this host is live', async () => {
    const created = await ask('avail-scope-1');
    await heartbeat({
      workerId: 'worker_other',
      organizationId: 'org_other',
      recordedAt: new Date(),
    });
    expect((await read(created.requestId)).executionAvailability?.state).toBe('waiting');

    await heartbeat({
      workerId: 'worker_own',
      organizationId: owner.organizationId,
      recordedAt: new Date(),
    });
    expect((await read(created.requestId)).executionAvailability).toBeUndefined();
  });
});
