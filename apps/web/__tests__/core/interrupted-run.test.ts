// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { performTurn } from '@/lib/core/turn-service';
import { setOperationalLogSinkForTests } from '@/lib/observability/log';

const owner = {
  organizationId: 'org_test_123',
  actorId: 'owner-1',
};

function claim(digest = 'abc') {
  return {
    stopped: false,
    outcomeKind: null,
    claimDigest: digest,
    errorClass: null,
    steps: 2,
    attempt: 1,
    isRetry: false,
    durationMs: 5,
    stopReason: null,
  };
}

function matchedRead(digest = 'abc') {
  return {
    readBackDigest: digest,
    verificationReference: digest,
    steps: 1,
    durationMs: 0,
    outcomeKind: null,
    errorClass: null,
    stopReason: null,
  };
}

function runCommand(idempotencyKey: string, targetUrl = 'http://127.0.0.1:9/ok') {
  return {
    organizationId: owner.organizationId,
    actorId: owner.actorId,
    idempotencyKey,
    kind: 'run' as const,
    targetUrl,
  };
}

describe('interrupted run recovery', () => {
  let db: TestDatabase;
  let lines: string[];

  beforeEach(async () => {
    db = await createTestDatabase();
    lines = [];
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    setOperationalLogSinkForTests((line) => {
      lines.push(line);
    });
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setOperationalLogSinkForTests(null);
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    await db.close();
  });

  async function requestFor(idempotencyKey: string) {
    return db.prisma.coreRequest.findFirst({
      where: { organizationId: owner.organizationId, idempotencyKey },
    });
  }

  async function interruptedAudits(requestId: string) {
    return db.prisma.coreAuditEvent.findMany({
      where: { requestId, action: 'execution_interrupted' },
    });
  }

  it('(1) createCoreExecution throws after running', async () => {
    const executionError = new Error('create execution failed');
    setDbRuntimeForTests({
      ...dbRuntime,
      createCoreExecution: async () => {
        throw executionError;
      },
    } as never);

    await expect(
      performTurn(runCommand('interrupt-1'), {
        db: db.prisma,
        execute: async () => claim(),
        verify: async () => matchedRead(),
      }),
    ).rejects.toBe(executionError);

    const request = await requestFor('interrupt-1');
    expect(request?.status).toBe('outcome_uncertain');
    const audits = await interruptedAudits(request?.id ?? '');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.outcome).toBe('outcome_uncertain');
    expect(audits[0]?.executionId).toBeNull();
    expect(audits[0]?.note).toBe(
      'The run ended with an unexpected error before its outcome was recorded. The outcome is uncertain.',
    );
    expect(await db.prisma.coreExecution.count({ where: { requestId: request?.id ?? '' } })).toBe(
      0,
    );
  });

  it('(2) createCoreAuditEvent throws for action execution_finished after the request is completed', async () => {
    const auditError = new Error('finish audit failed');
    setDbRuntimeForTests({
      ...dbRuntime,
      createCoreAuditEvent: async (
        client: Parameters<typeof dbRuntime.createCoreAuditEvent>[0],
        input: Parameters<typeof dbRuntime.createCoreAuditEvent>[1],
      ) => {
        if (input.action === 'execution_finished') {
          throw auditError;
        }
        return dbRuntime.createCoreAuditEvent(client, input);
      },
    } as never);

    await expect(
      performTurn(runCommand('interrupt-2'), {
        db: db.prisma,
        execute: async () => claim(),
        verify: async () => matchedRead(),
      }),
    ).rejects.toBe(auditError);

    const request = await requestFor('interrupt-2');
    expect(request?.status).toBe('completed');
    expect(await interruptedAudits(request?.id ?? '')).toHaveLength(0);
  });

  it('(3) the execute port runs a real cancel turn and createCoreExecution then throws', async () => {
    const executionError = new Error('create execution failed after cancel');
    setDbRuntimeForTests({
      ...dbRuntime,
      createCoreExecution: async () => {
        throw executionError;
      },
    } as never);

    await expect(
      performTurn(runCommand('interrupt-3'), {
        db: db.prisma,
        execute: async () => {
          const running = await requestFor('interrupt-3');
          await performTurn(
            {
              organizationId: owner.organizationId,
              actorId: owner.actorId,
              idempotencyKey: 'interrupt-3-cancel',
              kind: 'cancel',
              parentRequestId: running?.id,
            },
            { db: db.prisma },
          );
          return claim();
        },
        verify: async () => matchedRead(),
      }),
    ).rejects.toBe(executionError);

    const request = await requestFor('interrupt-3');
    expect(request?.status).toBe('cancelled');
    expect(await interruptedAudits(request?.id ?? '')).toHaveLength(0);
    expect(
      await db.prisma.coreAuditEvent.count({ where: { action: 'execution_interrupted' } }),
    ).toBe(0);
  });

  it('(4) the execute port calls performTurn again with the same idempotency key', async () => {
    const command = runCommand('interrupt-4');
    const result = await performTurn(command, {
      db: db.prisma,
      execute: async () => {
        const executionsBefore = await db.prisma.coreExecution.count();
        const auditsBefore = await db.prisma.coreAuditEvent.count();
        const replay = await performTurn(command, {
          db: db.prisma,
          execute: async () => claim('should-not-run'),
          verify: async () => matchedRead('should-not-run'),
        });
        expect(replay.created).toBe(false);
        expect(replay.status).toBe('running');
        expect(await db.prisma.coreExecution.count()).toBe(executionsBefore);
        expect(await db.prisma.coreAuditEvent.count()).toBe(auditsBefore);
        return claim();
      },
      verify: async () => matchedRead(),
    });

    expect(result.status).toBe('completed');
    expect(result.created).toBe(true);
    const request = await requestFor('interrupt-4');
    expect(await interruptedAudits(request?.id ?? '')).toHaveLength(0);
    expect(lines.some((line) => line.includes('core.turn.interrupted_run_recovery'))).toBe(false);
  });

  it('(5) createCoreExecution throws and the guarded markCoreRequestStatus call throws', async () => {
    const executionError = new Error('create execution failed');
    const recoveryError = new Error('guarded status update failed');
    setDbRuntimeForTests({
      ...dbRuntime,
      createCoreExecution: async () => {
        throw executionError;
      },
      markCoreRequestStatus: async (
        client: Parameters<typeof dbRuntime.markCoreRequestStatus>[0],
        organizationId: Parameters<typeof dbRuntime.markCoreRequestStatus>[1],
        requestId: Parameters<typeof dbRuntime.markCoreRequestStatus>[2],
        status: Parameters<typeof dbRuntime.markCoreRequestStatus>[3],
        options?: Parameters<typeof dbRuntime.markCoreRequestStatus>[4],
      ) => {
        if (status === 'outcome_uncertain') {
          throw recoveryError;
        }
        return dbRuntime.markCoreRequestStatus(client, organizationId, requestId, status, options);
      },
    } as never);

    await expect(
      performTurn(runCommand('interrupt-5'), {
        db: db.prisma,
        execute: async () => claim(),
        verify: async () => matchedRead(),
      }),
    ).rejects.toBe(executionError);

    const request = await requestFor('interrupt-5');
    expect(request?.status).toBe('running');
    expect(await interruptedAudits(request?.id ?? '')).toHaveLength(0);
    expect(lines.some((line) => line.includes('core.turn.interrupted_run_recovery'))).toBe(true);
  });

  it('(6) normal completion, a verifier mismatch and an off-allowlist refusal', async () => {
    const completed = await performTurn(runCommand('interrupt-6-ok'), {
      db: db.prisma,
      execute: async () => claim(),
      verify: async () => matchedRead(),
    });
    expect(completed.status).toBe('completed');

    const mismatch = await performTurn(runCommand('interrupt-6-mis'), {
      db: db.prisma,
      execute: async () => claim('aaa'),
      verify: async () => matchedRead('bbb'),
    });
    expect(mismatch.status).toBe('failed');
    expect(mismatch.outcomeKind).toBe('read_back_mismatch');

    const refused = await performTurn(runCommand('interrupt-6-off', 'https://example.com/page'), {
      db: db.prisma,
      execute: async () => claim(),
      verify: async () => matchedRead(),
    });
    expect(refused.status).toBe('failed');
    expect(refused.outcomeKind).toBe('origin_denied');

    expect(
      await db.prisma.coreAuditEvent.count({ where: { action: 'execution_interrupted' } }),
    ).toBe(0);
    expect(lines.some((line) => line.includes('core.turn.interrupted_run_recovery'))).toBe(false);
  });
});
