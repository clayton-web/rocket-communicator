import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '@aicaa/db/testing';
import { nanoToUsd, type SpendLedgerRow } from '@aicaa/rocket-core';
import { createDurableUsage } from '../src/usage-durable.js';

function row(
  callSequence: number,
  state: SpendLedgerRow['state'],
  costNano: number,
  extra: Partial<SpendLedgerRow> = {},
): SpendLedgerRow {
  return {
    id: `task:${callSequence}:${state}`,
    taskId: 'task',
    slot: 0,
    provider: 'openai',
    model: 'gpt-6.2-sol',
    capability: 'C1',
    callSequence,
    inputTokens: extra.inputTokens ?? 0,
    cachedInputTokens: extra.cachedInputTokens === undefined ? null : extra.cachedInputTokens,
    outputTokens: extra.outputTokens ?? 0,
    durationMs: 0,
    costNano,
    pricingVersion: 'price-v1',
    measurement: extra.measurement ?? 'estimated',
    providerReportedUsd: extra.providerReportedUsd ?? null,
    state,
    recordedAtMs: Date.UTC(2026, 11, 11, 12),
    refusal: null,
  };
}

describe('durable usage per call', () => {
  it('records each reconciled call and does not drop the second call on the same execution', async () => {
    const db = await createTestDatabase();
    try {
      const usage = createDurableUsage(db.prisma, 'org-host');
      await usage.sync(row(1, 'outstanding', 1_000_000));
      await usage.sync(row(2, 'outstanding', 2_000_000));
      await usage.sync(row(1, 'uncertain', 1_000_000));
      await usage.sync(row(2, 'uncertain', 2_000_000));
      await usage.sync(
        row(1, 'settled', 36_000, {
          inputTokens: 8,
          cachedInputTokens: 3,
          outputTokens: 2,
          measurement: 'actual',
          providerReportedUsd: 0.00004,
        }),
      );
      await usage.sync(
        row(2, 'settled', 20_000, {
          inputTokens: 4,
          cachedInputTokens: 0,
          outputTokens: 1,
          measurement: 'actual',
        }),
      );
      await usage.sync(
        row(1, 'settled', 36_000, {
          inputTokens: 8,
          cachedInputTokens: 3,
          outputTokens: 2,
          measurement: 'actual',
          providerReportedUsd: 0.00004,
        }),
      );

      const executionId = usage.executionId('task');
      expect(executionId).toBeTruthy();
      const rows = await db.prisma.coreUsageRecord.findMany({
        where: { executionId: executionId ?? '' },
      });
      const commitments = rows.filter((entry) => entry.kind === 'ai_cost_commitment');
      expect(commitments).toHaveLength(2);
      expect(commitments.every((entry) => entry.commitmentState === 'uncertain')).toBe(true);
      expect(commitments.find((entry) => entry.callSequence === 1)?.costAmount).toBeCloseTo(
        nanoToUsd(36_000),
      );
      expect(commitments.find((entry) => entry.callSequence === 1)?.measurementClass).toBe(
        'calculated',
      );
      expect(commitments.find((entry) => entry.callSequence === 2)?.costAmount).toBeCloseTo(
        nanoToUsd(20_000),
      );
      expect(rows.filter((entry) => entry.kind === 'reservation')).toHaveLength(2);
      expect(
        rows
          .filter((entry) => entry.kind === 'reservation')
          .map((entry) => entry.costAmount)
          .sort(),
      ).toEqual([nanoToUsd(1_000_000), nanoToUsd(2_000_000)].sort());
      expect(rows.filter((entry) => entry.kind === 'cached_input_tokens')).toHaveLength(2);
      expect(
        rows.find((entry) => entry.kind === 'cached_input_tokens' && entry.quantity === 3),
      ).toBeTruthy();
      expect(
        rows.find((entry) => entry.kind === 'uncached_input_tokens' && entry.quantity === 5),
      ).toBeTruthy();
      expect(rows.filter((entry) => entry.kind === 'provider_reported_cost')).toHaveLength(1);
      expect(rows.some((entry) => entry.kind === 'calculated_cost')).toBe(false);
      expect(rows.filter((entry) => entry.kind === 'input_tokens')).toHaveLength(2);
    } finally {
      await db.close();
    }
  });

  it('writes cached input for a reported zero and skips the row when the count is absent', async () => {
    const db = await createTestDatabase();
    try {
      const usage = createDurableUsage(db.prisma, 'org-cache');
      await usage.sync(row(1, 'outstanding', 1_000_000));
      await usage.sync(row(2, 'outstanding', 1_000_000));
      await usage.sync(
        row(1, 'settled', 10_000, {
          inputTokens: 4,
          outputTokens: 1,
          measurement: 'actual',
        }),
      );
      await usage.sync(
        row(2, 'settled', 10_000, {
          inputTokens: 4,
          cachedInputTokens: 0,
          outputTokens: 1,
          measurement: 'actual',
        }),
      );
      const executionId = usage.executionId('task');
      const rows = await db.prisma.coreUsageRecord.findMany({
        where: { executionId: executionId ?? '' },
      });
      const cached = rows.filter((entry) => entry.kind === 'cached_input_tokens');
      expect(cached).toHaveLength(1);
      expect(cached[0]?.quantity).toBe(0);
      expect(rows.filter((entry) => entry.kind === 'uncached_input_tokens')).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('refuses a step6 reservation above the configured limit', async () => {
    const db = await createTestDatabase();
    try {
      const usage = createDurableUsage(db.prisma, 'org-cap', {
        limitsFor: () => ({ taskLimitUsd: 0.01, monthLimitUsd: 0.01 }),
      });
      await expect(
        usage.sync({ ...row(1, 'outstanding', 50_000_000), capability: 'step6.readonly' }),
      ).rejects.toThrow('usage_refused:task');
    } finally {
      await db.close();
    }
  });
});
