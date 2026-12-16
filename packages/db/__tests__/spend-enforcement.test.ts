/**
 * Director ruling (5.0): the task and month ceilings count a settled call at its
 * attributable actual cost, and an outstanding or uncertain call at its
 * reservation, each call exactly once. Ceiling values are unchanged.
 */
import { describe, expect, it } from 'vitest';
import {
  buildCoreReport,
  durableSpendSql,
  parseDurableSpendRow,
  utcMonthWindow,
} from '@aicaa/rocket-core';
import {
  recordReconciledSpend,
  releaseCoreSpend,
  reserveCoreSpend,
  settleCoreSpend,
  summarizeCoreSpend,
  SPEND_LIMITS_OFF,
} from '../src/core/agent1-repository.js';
import { createCoreExecution, createCoreRequest } from '../src/core/core-repository.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const PRICE = 'price-v1';
type ReportUsageClass = Parameters<typeof buildCoreReport>[0]['usage'][number]['measurementClass'];

async function opened(db: TestDatabase, org: string, key: string) {
  const request = await createCoreRequest(db.prisma, {
    organizationId: org,
    actorId: 'owner',
    source: 'owner',
    derivedDescription: 'step6.readonly v1; objective enforcement',
    workflowId: 'step6.readonly',
    workflowVersion: '1',
    idempotencyKey: key,
  });
  const execution = await createCoreExecution(db.prisma, {
    requestId: request.record.id,
    organizationId: org,
    method: 'browser-ai',
    engine: 'execution-host',
    status: 'running',
    attempt: 1,
    isRetry: false,
    startedAt: new Date(),
    modelProvider: 'openai',
    modelId: 'gpt-6.2-sol',
  });
  return { requestId: request.record.id, executionId: execution.id };
}

async function totals(db: TestDatabase, org: string, executionIds: string[]) {
  const month = utcMonthWindow(new Date());
  const rows = await db.pglite.query(durableSpendSql(), [
    JSON.stringify(executionIds),
    org,
    month.start.toISOString(),
    month.end.toISOString(),
  ]);
  const parsed = parseDurableSpendRow(rows.rows[0]);
  if (!parsed.ok) throw new Error('durable spend row did not parse');
  return parsed.totals;
}

function usage(calculatedUsd: number) {
  return {
    inputTokens: 218,
    outputTokens: 103,
    calculatedUsd,
    pricingVersion: PRICE,
    source: 'provider' as const,
  };
}

async function reserve(
  db: TestDatabase,
  org: string,
  call: { requestId: string; executionId: string },
  callSequence: number,
  reservationUsd: number,
  limits: { taskLimitUsd: number | null; monthLimitUsd: number | null } = SPEND_LIMITS_OFF,
) {
  return reserveCoreSpend(db.prisma, {
    organizationId: org,
    requestId: call.requestId,
    executionId: call.executionId,
    callSequence,
    callClass: 'planning',
    reservationUsd,
    pricingVersion: PRICE,
    limits,
  });
}

describe('spend enforcement counts settled actuals', () => {
  it('counts a settled call at its actual cost, not its reservation', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-settled-actual';
      const a = await opened(db, org, 'settled-a');
      expect((await reserve(db, org, a, 1, 0.042702)).outcome).toBe('reserved');
      expect(await totals(db, org, [a.executionId])).toMatchObject({ taskUsd: 0.042702 });
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: a.executionId,
        callSequence: 1,
        usage: usage(0.001466),
      });
      const after = await totals(db, org, [a.executionId]);
      expect(after.taskUsd).toBeCloseTo(0.001466, 12);
      expect(after.organizationMonthUsd).toBeCloseTo(0.001466, 12);
      expect(after.globalMonthUsd).toBeCloseTo(0.001466, 12);
      expect(await summarizeCoreSpend(db.prisma, org, a.executionId)).toMatchObject({
        committed: 0.042702,
        calculated: 0.001466,
        countedAgainstCeiling: 0.001466,
      });
    } finally {
      await db.close();
    }
  });

  it('counts outstanding and uncertain calls at their reservation, reconciled or not', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-outstanding-uncertain';
      const t = await opened(db, org, 'mixed');
      await reserve(db, org, t, 1, 0.1); // stays outstanding
      await reserve(db, org, t, 2, 0.2);
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: t.executionId,
        callSequence: 2,
        usage: null, // uncertain, not reconciled
      });
      await reserve(db, org, t, 3, 0.3);
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: t.executionId,
        callSequence: 3,
        usage: null,
      });
      expect(
        await recordReconciledSpend(db.prisma, {
          organizationId: org,
          executionId: t.executionId,
          callSequence: 3,
          usage: usage(0.01),
        }),
      ).toEqual({ recorded: true });
      await reserve(db, org, t, 4, 0.4);
      await releaseCoreSpend(db.prisma, {
        organizationId: org,
        executionId: t.executionId,
        callSequence: 4,
      });
      const counted = await totals(db, org, [t.executionId]);
      // 0.1 outstanding + 0.2 uncertain + 0.3 reconciled uncertain; released 0.4 is out.
      expect(counted.taskUsd).toBeCloseTo(0.6, 12);
      expect(counted.organizationMonthUsd).toBeCloseTo(0.6, 12);
      const summary = await summarizeCoreSpend(db.prisma, org, t.executionId);
      expect(summary.countedAgainstCeiling).toBeCloseTo(0.6, 12);
    } finally {
      await db.close();
    }
  });

  it('never counts a call twice and the report, summary and query agree', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-no-double';
      const a = await opened(db, org, 'double-a');
      const b = await opened(db, org, 'double-b');
      await reserve(db, org, a, 1, 0.4);
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: a.executionId,
        callSequence: 1,
        usage: usage(0.01),
      });
      // A settle replay changes nothing.
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: a.executionId,
        callSequence: 1,
        usage: usage(0.01),
      });
      await reserve(db, org, b, 1, 0.25);
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: b.executionId,
        callSequence: 1,
        usage: null,
      });
      await recordReconciledSpend(db.prisma, {
        organizationId: org,
        executionId: b.executionId,
        callSequence: 1,
        usage: usage(0.02),
      });
      const rows = await db.prisma.coreUsageRecord.findMany({ where: { organizationId: org } });
      expect(rows.filter((row) => row.kind === 'reservation')).toHaveLength(2);
      const counted = await totals(db, org, [a.executionId, b.executionId]);
      // a: 0.01 actual (its 0.4 reservation row is not counted); b: 0.25 reserved once.
      expect(counted.taskUsd).toBeCloseTo(0.26, 12);
      expect(counted.organizationMonthUsd).toBeCloseTo(0.26, 12);
      const summaries = await Promise.all(
        [a, b].map((call) => summarizeCoreSpend(db.prisma, org, call.executionId)),
      );
      expect(summaries[0]?.countedAgainstCeiling).toBeCloseTo(0.01, 12);
      expect(summaries[1]?.countedAgainstCeiling).toBeCloseTo(0.25, 12);
      const now = Date.now();
      const report = buildCoreReport({
        from: new Date(now - 3_600_000).toISOString(),
        to: new Date(now + 3_600_000).toISOString(),
        requests: 2,
        executions: [],
        usage: rows.map((row) => ({
          kind: row.kind,
          quantity: row.quantity,
          costAmount: row.costAmount,
          measurementClass: row.measurementClass as ReportUsageClass,
          commitmentState: row.commitmentState,
          callSequence: row.callSequence,
          executionId: row.executionId,
        })),
      });
      expect(report.spend.countedAgainstCeilingUsd).toBeCloseTo(counted.organizationMonthUsd, 12);
    } finally {
      await db.close();
    }
  });

  it('keeps provider-reported cost apart from calculated cost and enforces only the calculated actual', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-provider-reported';
      const a = await opened(db, org, 'provider-a');
      await reserve(db, org, a, 1, 0.042702);
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: a.executionId,
        callSequence: 1,
        usage: { ...usage(0.001466), providerReportedUsd: 0.0031 },
      });
      const counted = await totals(db, org, [a.executionId]);
      expect(counted.taskUsd).toBeCloseTo(0.001466, 12);
      const rows = await db.prisma.coreUsageRecord.findMany({ where: { organizationId: org } });
      expect(rows.find((row) => row.kind === 'provider_reported_cost')).toMatchObject({
        costAmount: 0.0031,
        measurementClass: 'provider_reported',
      });
      const now = Date.now();
      const report = buildCoreReport({
        from: new Date(now - 3_600_000).toISOString(),
        to: new Date(now + 3_600_000).toISOString(),
        requests: 1,
        executions: [],
        usage: rows.map((row) => ({
          kind: row.kind,
          quantity: row.quantity,
          costAmount: row.costAmount,
          measurementClass: row.measurementClass as ReportUsageClass,
          commitmentState: row.commitmentState,
          callSequence: row.callSequence,
          executionId: row.executionId,
        })),
      });
      expect(report.providerReportedUsd).toBeCloseTo(0.0031, 12);
      expect(report.spend.actualUsd).toBeCloseTo(0.001466, 12);
      expect(report.spend.countedAgainstCeilingUsd).toBeCloseTo(0.001466, 12);
    } finally {
      await db.close();
    }
  });

  it('admits reservations near the month ceiling only while they fit, without changing the ceiling', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-near-ceiling';
      const limits = { taskLimitUsd: null, monthLimitUsd: 1 };
      const seed = await opened(db, org, 'near-seed');
      await reserve(db, org, seed, 1, 0.9, limits);
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: seed.executionId,
        callSequence: 1,
        usage: usage(0.5),
      });
      const calls = await Promise.all([1, 2, 3, 4].map((n) => opened(db, org, `near-${n}`)));
      // Under the old rule the 0.9 settled reservation left room for none of these.
      const results = await Promise.all(
        calls.map((call) => reserve(db, org, call, 1, 0.2, limits)),
      );
      const reserved = results.filter((result) => result.outcome === 'reserved');
      const refused = results.filter((result) => result.outcome === 'refused');
      expect(reserved).toHaveLength(2);
      expect(refused).toHaveLength(2);
      for (const result of refused) {
        expect(result).toMatchObject({ reason: 'organization_month' });
      }
      const counted = await totals(db, org, []);
      expect(counted.organizationMonthUsd).toBeCloseTo(0.9, 12);
      expect(counted.organizationMonthUsd).toBeLessThanOrEqual(1);
    } finally {
      await db.close();
    }
  });
});
