// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as state } from '@/app/api/v1/core/state/route';
import { POST as confirm } from '@/app/api/v1/core/confirm/route';
import { POST as reject } from '@/app/api/v1/core/reject/route';
import { performTurn } from '@/lib/core/turn-service';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_test_123',
  role: 'owner' as const,
  displayName: 'Owner',
};

function jsonRequest(path: string, body: unknown): Request {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Core routes', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  it('refuses every route when the Core flag is off', async () => {
    delete process.env.CORE_ENABLED;
    const response = await turn(
      jsonRequest('/api/v1/core/turns', {
        idempotencyKey: 'flag-off-001',
        kind: 'report',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
      }),
    );
    expect(response.status).toBe(403);
    const confirmResponse = await confirm();
    const rejectResponse = await reject();
    expect(confirmResponse.status).toBe(403);
    expect(rejectResponse.status).toBe(403);
  });

  it('requires an owner session when the flag is on', async () => {
    vi.mocked(requireOwnerSession).mockResolvedValue(null);
    const response = await turn(
      jsonRequest('/api/v1/core/turns', {
        idempotencyKey: 'no-session-1',
        kind: 'report',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
      }),
    );
    expect(response.status).toBe(401);
  });

  it('creates one request for a repeated report tap and leaves confirm and reject unused', async () => {
    const body = {
      idempotencyKey: 'report-tap-01',
      kind: 'report',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
    };
    const first = await turn(jsonRequest('/api/v1/core/turns', body));
    const second = await turn(jsonRequest('/api/v1/core/turns', body));
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const firstBody = await first.json();
    const secondBody = await second.json();
    expect(secondBody.requestId).toBe(firstBody.requestId);
    expect(secondBody.created).toBe(false);
    expect(firstBody.result.tokens).toBe('n/a');
    expect(firstBody.result.cost).toBe('n/a');
    expect(firstBody.result.tokenDetail).toBe('n/a (deterministic)');
    expect(JSON.stringify(firstBody.result)).toBe(JSON.stringify(secondBody.result));

    const confirmResponse = await confirm();
    expect(confirmResponse.status).toBe(409);
    const rejectResponse = await reject();
    expect(rejectResponse.status).toBe(409);
    const count = await db.prisma.coreRequest.count();
    expect(count).toBe(1);
  });

  it('exposes running status before the engine returns and does not run twice', async () => {
    let calls = 0;
    const command = {
      organizationId: owner.organizationId,
      actorId: owner.ownerId,
      idempotencyKey: 'run-once-0001',
      kind: 'run' as const,
      targetUrl: 'http://127.0.0.1:9/unused',
    };
    const result = await performTurn(command, {
      db: db.prisma,
      execute: async () => {
        calls += 1;
        const current = await db.prisma.coreRequest.findFirst({
          where: { organizationId: owner.organizationId, idempotencyKey: 'run-once-0001' },
        });
        expect(current?.status).toBe('running');
        return {
          stopped: false,
          outcomeKind: null,
          claimDigest: 'abc',
          errorClass: null,
          steps: 2,
          attempt: 1,
          isRetry: false,
          durationMs: 5,
          stopReason: null,
        };
      },
      verify: async () => ({
        readBackDigest: 'abc',
        verificationReference: 'abc',
        steps: 1,
        durationMs: 0,
        outcomeKind: null,
        errorClass: null,
        stopReason: null,
      }),
    });
    expect(calls).toBe(1);
    expect(result.status).toBe('completed');
    expect(result.verificationReference).toBe('abc');

    const again = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.ownerId,
        idempotencyKey: 'run-once-0001',
        kind: 'run',
        targetUrl: 'http://127.0.0.1:9/unused',
      },
      {
        db: db.prisma,
        execute: async () => {
          calls += 1;
          throw new Error('must not run again');
        },
      },
    );
    expect(again.requestId).toBe(result.requestId);
    expect(again.created).toBe(false);
    expect(calls).toBe(1);

    const read = await state(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${result.requestId}`),
    );
    expect(read.status).toBe(200);
    const readBody = await read.json();
    expect(readBody.history.items.map((item: { id: string }) => item.id)).toContain(
      result.requestId,
    );
  });
});
