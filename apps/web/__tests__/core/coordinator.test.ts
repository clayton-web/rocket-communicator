// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import {
  SYNTHETIC_PAGE_READ_CAPABILITY,
  canonicalCoordinatorDecision,
  coordinate,
  selectCapability,
  type AgentCapability,
} from '@aicaa/rocket-core';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { performTurn } from '@/lib/core/turn-service';

const owner = {
  organizationId: 'org_test_123',
  actorId: 'owner-1',
};

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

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

describe('coordinator integration', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbRuntimeForTests(dbRuntime as never);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    resetDbRuntimeForTests();
    await db.close();
  });

  it('fails closed for unknown, disabled, and duplicate capabilities', () => {
    expect(selectCapability([], 'synthetic-page-read', '1')).toEqual({
      outcome: 'refused',
      failure: 'unknown',
    });
    const disabled: AgentCapability = { ...SYNTHETIC_PAGE_READ_CAPABILITY, enabled: false };
    expect(selectCapability([disabled], 'synthetic-page-read', '1').outcome).toBe('refused');
    expect(
      selectCapability(
        [SYNTHETIC_PAGE_READ_CAPABILITY, { ...SYNTHETIC_PAGE_READ_CAPABILITY }],
        'synthetic-page-read',
        '1',
      ).outcome,
    ).toBe('refused');
  });

  it('completes a run only when the separate verifier matches, and records usage', async () => {
    const execute = vi.fn(async () => claim());
    const result = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        idempotencyKey: 'coord-ok-0001',
        kind: 'run',
        targetUrl: 'http://127.0.0.1:9/ok',
      },
      { db: db.prisma, execute, verify: async () => matchedRead() },
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('completed');
    expect(result.verificationReference).toBe('abc');
    expect(result.workflowId).toBe('synthetic-page-read');

    const request = await db.prisma.coreRequest.findFirst({
      where: { organizationId: owner.organizationId, idempotencyKey: 'coord-ok-0001' },
    });
    expect(request?.workflowId).toBe('synthetic-page-read');
    expect(request?.workflowVersion).toBe('1');
    expect(request?.actorId).toBe(owner.actorId);
    const usage = await db.prisma.coreUsageRecord.findMany({
      where: { organizationId: owner.organizationId },
    });
    expect(usage).toHaveLength(4);
    const audits = await db.prisma.coreAuditEvent.findMany({
      where: { organizationId: owner.organizationId, requestId: request?.id },
    });
    expect(audits.some((row) => row.note.includes('assembled-context'))).toBe(true);
  });

  it('does not complete from an executor claim when the verifier result is missing', async () => {
    const result = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        idempotencyKey: 'coord-miss-01',
        kind: 'run',
        targetUrl: 'http://127.0.0.1:9/ok',
      },
      { db: db.prisma, execute: async () => claim(), verify: async () => null },
    );
    expect(result.status).toBe('outcome_uncertain');
    expect(result.status).not.toBe('completed');
    const usage = await db.prisma.coreUsageRecord.findMany({
      where: { organizationId: owner.organizationId },
    });
    expect(usage).toHaveLength(4);
  });

  it('fails a verifier mismatch', async () => {
    const result = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        idempotencyKey: 'coord-mis-001',
        kind: 'run',
        targetUrl: 'http://127.0.0.1:9/ok',
      },
      {
        db: db.prisma,
        execute: async () => claim('aaa'),
        verify: async () => matchedRead('bbb'),
      },
    );
    expect(result.status).toBe('failed');
    expect(result.outcomeKind).toBe('read_back_mismatch');
  });

  it('stops an off-allowlist target, a consequential action, and a budget breach before the executor', async () => {
    const execute = vi.fn(async () => claim());
    const off = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        idempotencyKey: 'coord-off-0001',
        kind: 'run',
        targetUrl: 'https://example.com/page',
      },
      { db: db.prisma, execute },
    );
    expect(off.status).toBe('failed');
    expect(off.outcomeKind).toBe('origin_denied');

    const consequential: AgentCapability = {
      ...SYNTHETIC_PAGE_READ_CAPABILITY,
      consequential: true,
    };
    const approval = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        idempotencyKey: 'coord-con-0001',
        kind: 'run',
        targetUrl: 'http://127.0.0.1:9/ok',
      },
      { db: db.prisma, execute, registry: [consequential] },
    );
    expect(approval.status).toBe('failed');
    expect(approval.outcomeKind).toBe('approval_required');

    const tight: AgentCapability = {
      ...SYNTHETIC_PAGE_READ_CAPABILITY,
      budget: { ...SYNTHETIC_PAGE_READ_CAPABILITY.budget, maxSteps: 0 },
    };
    const breach = await performTurn(
      {
        organizationId: owner.organizationId,
        actorId: owner.actorId,
        idempotencyKey: 'coord-bud-0001',
        kind: 'run',
        targetUrl: 'http://127.0.0.1:9/ok',
      },
      { db: db.prisma, execute, registry: [tight] },
    );
    expect(breach.status).toBe('failed');
    expect(breach.outcomeKind).toBe('budget_breach');
    expect(execute).not.toHaveBeenCalled();

    const usage = await db.prisma.coreUsageRecord.findMany({
      where: { organizationId: owner.organizationId },
    });
    expect(usage.length).toBeGreaterThanOrEqual(12);
  });

  it('keeps the canonical decision byte-identical across three runs', async () => {
    const request = {
      capabilityId: 'synthetic-page-read',
      capabilityVersion: '1',
      targetUrl: 'http://127.0.0.1:9/ok',
      coreEnabled: true,
      projected: { steps: 1, aiTokens: 0, durationMs: 0, retries: 0, estimatedCostUsd: 0 },
    };
    const runs = await Promise.all(
      [4, 8, 15].map((durationMs) =>
        coordinate(request, {
          digest: sha256,
          execute: async () => ({ ...claim(), durationMs }),
          verify: async () => matchedRead(),
        }),
      ),
    );
    const canonical = runs.map(canonicalCoordinatorDecision);
    expect(canonical[0]).toBe(canonical[1]);
    expect(canonical[1]).toBe(canonical[2]);
    expect(runs.map((result) => result.run.durationMs)).toEqual([4, 8, 15]);
  });
});
