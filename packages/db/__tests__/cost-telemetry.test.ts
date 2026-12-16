import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  durableSpendByCapabilitySql,
  durableSpendByModelSql,
  durableSpendSql,
  parseDurableSpendRow,
  SPEND_LIMITS_OFF,
  utcMonthWindow,
  withinSpendLimits,
} from '@aicaa/rocket-core';
import {
  recordReconciledSpend,
  reserveCoreSpend,
  settleCoreSpend,
  summarizeCoreSpend,
  type CoreSpendUsage,
} from '../src/core/agent1-repository.js';
import { createCoreExecution, createCoreRequest } from '../src/core/core-repository.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const LIMITS = { taskLimitUsd: 0.5, monthLimitUsd: 50 } as const;

async function opened(db: TestDatabase, org: string, key: string) {
  const request = await createCoreRequest(db.prisma, {
    organizationId: org,
    actorId: 'owner',
    source: 'owner',
    derivedDescription: 'synthetic-ai-browse v1; objective telemetry',
    workflowId: 'synthetic-ai-browse',
    workflowVersion: '1',
    idempotencyKey: key,
  });
  const execution = await createCoreExecution(db.prisma, {
    requestId: request.record.id,
    organizationId: org,
    method: 'browser-ai',
    engine: 'mock-planner',
    status: 'running',
    attempt: 1,
    isRetry: false,
    startedAt: new Date(),
    modelProvider: 'openai',
    modelId: 'gpt-6.2-sol',
  });
  return { requestId: request.record.id, executionId: execution.id };
}

async function spendTotals(db: TestDatabase, org: string, executionId: string) {
  const now = new Date();
  const month = utcMonthWindow(now);
  const rows = await db.pglite.query(durableSpendSql(), [
    JSON.stringify([executionId]),
    org,
    month.start.toISOString(),
    month.end.toISOString(),
  ]);
  return parseDurableSpendRow(rows.rows[0]);
}

describe('cost telemetry', () => {
  it('settles the actual cost and counts it, not the reservation, against limits', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-telemetry';
      const { requestId, executionId } = await opened(db, org, 'telemetry-settle');
      const reserved = await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.4,
        pricingVersion: 'price-v1',
        limits: LIMITS,
      });
      expect(reserved.outcome).toBe('reserved');
      const usage: CoreSpendUsage = {
        inputTokens: 100,
        outputTokens: 5,
        cachedInputTokens: 30,
        calculatedUsd: 0.01,
        pricingVersion: 'price-v1',
        source: 'provider',
        providerReportedUsd: 0.02,
      };
      const settled = await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage,
      });
      expect(settled.transitioned).toBe(true);
      expect(settled.row.commitmentState).toBe('settled');
      expect(settled.row.costAmount).toBe(0.01);
      expect(settled.row.measurementClass).toBe('calculated');

      const rows = await db.prisma.coreUsageRecord.findMany({ where: { executionId } });
      const byKind = new Map(rows.map((row) => [row.kind, row]));
      expect(byKind.has('calculated_cost')).toBe(false);
      expect(byKind.get('reservation')).toMatchObject({
        costAmount: 0.4,
        measurementClass: 'estimated',
        commitmentState: 'settled',
        quantity: 1,
      });
      expect(byKind.get('cached_input_tokens')).toMatchObject({
        quantity: 30,
        measurementClass: 'provider_reported',
      });
      expect(byKind.get('uncached_input_tokens')).toMatchObject({
        quantity: 70,
        measurementClass: 'provider_reported',
      });
      expect(byKind.get('input_tokens')?.quantity).toBe(100);
      expect(byKind.get('provider_reported_cost')).toMatchObject({
        costAmount: 0.02,
        measurementClass: 'provider_reported',
      });

      const enforced = await spendTotals(db, org, executionId);
      // Director ruling (5.0): a settled call counts its actual cost against the ceilings.
      expect(enforced).toMatchObject({ ok: true, totals: { taskUsd: 0.01 } });
      const replay = await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage,
      });
      expect(replay.transitioned).toBe(false);
      expect(
        await db.prisma.coreUsageRecord.count({
          where: { executionId, kind: 'input_tokens' },
        }),
      ).toBe(1);

      const blocked = await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 2,
        callClass: 'retry',
        reservationUsd: 0.5,
        pricingVersion: 'price-v1',
        limits: LIMITS,
      });
      // 0.01 actual + 0.5 reserved is above the 0.5 task ceiling.
      expect(blocked).toEqual({ outcome: 'refused', reason: 'task' });

      const month = utcMonthWindow(new Date());
      const byModel = await db.pglite.query<{ total: number }>(durableSpendByModelSql(), [
        month.start.toISOString(),
        month.end.toISOString(),
      ]);
      expect(byModel.rows).toEqual([
        expect.objectContaining({ provider: 'openai', model: 'gpt-6.2-sol', total: 0.01 }),
      ]);
      const byCapability = await db.pglite.query<{ capability: string; total: number }>(
        durableSpendByCapabilitySql(),
        [month.start.toISOString(), month.end.toISOString()],
      );
      expect(byCapability.rows).toEqual([
        expect.objectContaining({ capability: 'synthetic-ai-browse', total: 0.01 }),
      ]);
      expect(await summarizeCoreSpend(db.prisma, org, executionId)).toEqual({
        committed: 0.4,
        calculated: 0.01,
        countedAgainstCeiling: 0.01,
        measurementClass: 'calculated',
      });
      // Under the old rule (0.4 held) this 0.45 reservation was refused.
      const fits = await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 3,
        callClass: 'retry',
        reservationUsd: 0.45,
        pricingVersion: 'price-v1',
        limits: LIMITS,
      });
      expect(fits.outcome).toBe('reserved');
      expect(await spendTotals(db, org, executionId)).toMatchObject({
        ok: true,
        totals: { taskUsd: 0.46 },
      });
    } finally {
      await db.close();
    }
  });

  it('labels an estimated settle as estimated and does not invent a provider cost or cache split', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-estimated';
      const { requestId, executionId } = await opened(db, org, 'telemetry-estimated');
      await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.2,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      });
      const settled = await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage: {
          inputTokens: 10,
          outputTokens: 2,
          calculatedUsd: 0.05,
          pricingVersion: 'price-v1',
          source: 'estimated',
          cachedInputTokens: null,
          providerReportedUsd: null,
        },
      });
      expect(settled.row.measurementClass).toBe('estimated');
      expect(settled.row.costAmount).toBe(0.05);
      const rows = await db.prisma.coreUsageRecord.findMany({ where: { executionId } });
      expect(rows.some((row) => row.kind === 'cached_input_tokens')).toBe(false);
      expect(rows.some((row) => row.kind === 'uncached_input_tokens')).toBe(false);
      expect(rows.some((row) => row.kind === 'provider_reported_cost')).toBe(false);
      expect(rows.some((row) => row.kind === 'calculated_cost')).toBe(false);
      expect(rows.find((row) => row.kind === 'input_tokens')).toMatchObject({
        quantity: 10,
        measurementClass: 'estimated',
      });
      expect(rows.find((row) => row.kind === 'reservation')?.costAmount).toBe(0.2);
      expect(await summarizeCoreSpend(db.prisma, org, executionId)).toEqual({
        committed: 0.2,
        calculated: 0.05,
        countedAgainstCeiling: 0.05,
        measurementClass: 'estimated',
      });
      const zeroCharge = await opened(db, org, 'telemetry-zero-charge');
      await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId: zeroCharge.requestId,
        executionId: zeroCharge.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.2,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      });
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: zeroCharge.executionId,
        callSequence: 1,
        usage: {
          inputTokens: 4,
          outputTokens: 1,
          cachedInputTokens: 0,
          calculatedUsd: 0.03,
          pricingVersion: 'price-v1',
          source: 'provider',
          providerReportedUsd: 0,
        },
      });
      const charge = await db.prisma.coreUsageRecord.findFirst({
        where: { executionId: zeroCharge.executionId, kind: 'provider_reported_cost' },
      });
      expect(charge).toMatchObject({ costAmount: 0, measurementClass: 'provider_reported' });
      expect(
        await db.prisma.coreUsageRecord.findFirst({
          where: { executionId: zeroCharge.executionId, kind: 'cached_input_tokens' },
        }),
      ).toMatchObject({ quantity: 0, measurementClass: 'provider_reported' });
      expect(
        await db.prisma.coreUsageRecord.findFirst({
          where: { executionId: zeroCharge.executionId, kind: 'uncached_input_tokens' },
        }),
      ).toMatchObject({ quantity: 4 });
    } finally {
      await db.close();
    }
  });

  it('records each reconciled call once and still limits on the reservation', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-reconcile';
      const { requestId, executionId } = await opened(db, org, 'telemetry-reconcile');
      await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      });
      await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 2,
        callClass: 'retry',
        reservationUsd: 0.2,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      });
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage: null,
      });
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 2,
        usage: null,
      });
      const first: CoreSpendUsage = {
        inputTokens: 10,
        outputTokens: 1,
        cachedInputTokens: 4,
        calculatedUsd: 0.04,
        pricingVersion: 'price-v1',
        source: 'provider',
        providerReportedUsd: 0.009,
      };
      const second: CoreSpendUsage = {
        inputTokens: 6,
        outputTokens: 2,
        cachedInputTokens: 1,
        calculatedUsd: 0.02,
        pricingVersion: 'price-v1',
        source: 'estimated',
      };
      expect(
        await recordReconciledSpend(db.prisma, {
          organizationId: org,
          executionId,
          callSequence: 1,
          usage: first,
        }),
      ).toEqual({ recorded: true });
      expect(
        await recordReconciledSpend(db.prisma, {
          organizationId: org,
          executionId,
          callSequence: 2,
          usage: second,
        }),
      ).toEqual({ recorded: true });
      expect(
        await recordReconciledSpend(db.prisma, {
          organizationId: org,
          executionId,
          callSequence: 1,
          usage: first,
        }),
      ).toEqual({ recorded: false });

      const rows = await db.prisma.coreUsageRecord.findMany({ where: { executionId } });
      const commitments = rows.filter((row) => row.kind === 'ai_cost_commitment');
      expect(commitments.map((row) => row.commitmentState)).toEqual(['uncertain', 'uncertain']);
      expect(commitments.find((row) => row.callSequence === 1)).toMatchObject({
        costAmount: 0.04,
        measurementClass: 'calculated',
      });
      expect(commitments.find((row) => row.callSequence === 2)).toMatchObject({
        costAmount: 0.02,
        measurementClass: 'estimated',
      });
      expect(
        rows
          .filter((row) => row.kind === 'reservation')
          .map((row) => row.costAmount)
          .sort(),
      ).toEqual([0.2, 0.3]);
      expect(rows.filter((row) => row.kind === 'input_tokens')).toHaveLength(2);
      expect(rows.filter((row) => row.kind === 'cached_input_tokens')).toHaveLength(2);
      expect(rows.filter((row) => row.kind === 'provider_reported_cost')).toHaveLength(1);
      expect(rows.some((row) => row.kind === 'calculated_cost')).toBe(false);

      const enforced = await spendTotals(db, org, executionId);
      expect(enforced).toMatchObject({ ok: true, totals: { taskUsd: 0.5 } });
      if (!enforced.ok) return;
      expect(
        withinSpendLimits({
          ...enforced.totals,
          reservationUsd: 0.01,
          limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
        }),
      ).toEqual({ ok: false, reason: 'task' });
    } finally {
      await db.close();
    }
  });

  it('keeps an explicit unlimited configuration open after the actual cost is below the reservation', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-unlimited';
      const { requestId, executionId } = await opened(db, org, 'telemetry-unlimited');
      const base = {
        organizationId: org,
        requestId,
        executionId,
        callClass: 'planning',
        pricingVersion: 'price-v1',
      };
      const first = await reserveCoreSpend(db.prisma, {
        ...base,
        callSequence: 1,
        reservationUsd: 40,
        limits: SPEND_LIMITS_OFF,
      });
      expect(first.outcome).toBe('reserved');
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          calculatedUsd: 0.01,
          pricingVersion: 'price-v1',
          source: 'provider',
        },
      });
      const second = await reserveCoreSpend(db.prisma, {
        ...base,
        callSequence: 2,
        reservationUsd: 40,
        limits: SPEND_LIMITS_OFF,
      });
      expect(second.outcome).toBe('reserved');
      const capped = await reserveCoreSpend(db.prisma, {
        ...base,
        callSequence: 3,
        reservationUsd: 0.1,
        // 0.01 settled actual + 40 outstanding + 0.1 is above 40.05.
        limits: { taskLimitUsd: 40.05, monthLimitUsd: 50 },
      });
      expect(capped).toEqual({ outcome: 'refused', reason: 'task' });
      const missing = await reserveCoreSpend(db.prisma, {
        ...base,
        callSequence: 4,
        reservationUsd: 0.1,
      });
      expect(missing).toEqual({ outcome: 'refused', reason: 'malformed' });
    } finally {
      await db.close();
    }
  });

  it('still counts a legacy settled commitment that has no reservation row', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-legacy';
      const { executionId } = await opened(db, org, 'telemetry-legacy');
      const now = new Date();
      await db.prisma.coreUsageRecord.create({
        data: {
          id: 'cu_legacy',
          executionId,
          organizationId: org,
          kind: 'ai_cost_commitment',
          quantity: null,
          unit: 'usd',
          costAmount: 1.25,
          currency: 'USD',
          pricingVersion: 'price-v1',
          measurementClass: 'estimated',
          commitmentState: 'settled',
          callSequence: 1,
          callClass: 'planning',
          recordedAt: now,
        },
      });
      const enforced = await spendTotals(db, org, executionId);
      expect(enforced).toMatchObject({ ok: true, totals: { taskUsd: 1.25 } });
    } finally {
      await db.close();
    }
  });

  it('returns the reservation amount when a later reserve finds the settled call', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-existing';
      const { requestId, executionId } = await opened(db, org, 'telemetry-existing');
      const base = {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.4,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      };
      expect((await reserveCoreSpend(db.prisma, base)).outcome).toBe('reserved');
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage: {
          inputTokens: 8,
          outputTokens: 1,
          calculatedUsd: 0.01,
          pricingVersion: 'price-v1',
          source: 'provider',
        },
      });
      const again = await reserveCoreSpend(db.prisma, base);
      expect(again).toMatchObject({ outcome: 'existing', amount: 0.4 });
    } finally {
      await db.close();
    }
  });

  it('does not count a legacy reconciled uncertain call twice', async () => {
    const db = await createTestDatabase();
    try {
      const org = 'org-legacy-reconcile';
      const { requestId, executionId } = await opened(db, org, 'telemetry-legacy-reconcile');
      await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId,
        executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      });
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId,
        callSequence: 1,
        usage: null,
      });
      const legacyId = createHash('sha256')
        .update(`ro:${executionId}:1`)
        .digest('hex')
        .slice(0, 32);
      await db.prisma.coreUsageRecord.create({
        data: {
          id: legacyId,
          executionId,
          organizationId: org,
          kind: 'calculated_cost',
          quantity: null,
          unit: 'usd',
          costAmount: 0.04,
          currency: 'USD',
          pricingVersion: 'price-v1',
          measurementClass: 'calculated',
        },
      });
      const usage: CoreSpendUsage = {
        inputTokens: 10,
        outputTokens: 1,
        calculatedUsd: 0.05,
        pricingVersion: 'price-v1',
        source: 'provider',
      };
      expect(
        await recordReconciledSpend(db.prisma, {
          organizationId: org,
          executionId,
          callSequence: 1,
          usage,
        }),
      ).toEqual({ recorded: false });
      const commitment = await db.prisma.coreUsageRecord.findFirst({
        where: { executionId, kind: 'ai_cost_commitment' },
      });
      expect(commitment?.costAmount).toBe(0.3);
      expect(await summarizeCoreSpend(db.prisma, org, executionId)).toEqual({
        committed: 0.3,
        calculated: 0.04,
        countedAgainstCeiling: 0.3,
        measurementClass: 'calculated',
      });

      const other = await opened(db, org, 'telemetry-legacy-random');
      await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId: other.requestId,
        executionId: other.executionId,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.3,
        pricingVersion: 'price-v1',
        limits: SPEND_LIMITS_OFF,
      });
      await settleCoreSpend(db.prisma, {
        organizationId: org,
        executionId: other.executionId,
        callSequence: 1,
        usage: null,
      });
      await db.prisma.coreUsageRecord.create({
        data: {
          id: 'cu_random_legacy',
          executionId: other.executionId,
          organizationId: org,
          kind: 'calculated_cost',
          quantity: null,
          unit: 'usd',
          costAmount: 0.04,
          currency: 'USD',
          pricingVersion: 'price-v1',
          measurementClass: 'calculated',
        },
      });
      expect(
        await recordReconciledSpend(db.prisma, {
          organizationId: org,
          executionId: other.executionId,
          callSequence: 1,
          usage,
        }),
      ).toEqual({ recorded: true });
      expect(await summarizeCoreSpend(db.prisma, org, other.executionId)).toEqual({
        committed: 0.3,
        calculated: 0.05,
        countedAgainstCeiling: 0.3,
        measurementClass: 'calculated',
      });
    } finally {
      await db.close();
    }
  });
});
