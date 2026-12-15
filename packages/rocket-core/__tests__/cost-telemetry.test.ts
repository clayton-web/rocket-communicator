import { describe, expect, it } from 'vitest';
import { buildCoreReport } from '../src/report.js';

const window = {
  from: '2026-12-01T00:00:00.000Z',
  to: '2026-12-02T00:00:00.000Z',
} as const;

describe('cost report telemetry', () => {
  it('separates the reservation, calculated cost, estimated cost, and a provider-reported cost', () => {
    const report = buildCoreReport({
      ...window,
      requests: 1,
      executions: [],
      usage: [
        {
          kind: 'reservation',
          quantity: 1,
          costAmount: 0.4,
          measurementClass: 'estimated',
          commitmentState: 'settled',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.01,
          measurementClass: 'calculated',
          commitmentState: 'settled',
          callSequence: 1,
        },
        {
          kind: 'reservation',
          quantity: 2,
          costAmount: 0.2,
          measurementClass: 'estimated',
          commitmentState: 'uncertain',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.05,
          measurementClass: 'estimated',
          commitmentState: 'uncertain',
          callSequence: 2,
        },
        {
          kind: 'provider_reported_cost',
          quantity: null,
          costAmount: 0.02,
          measurementClass: 'provider_reported',
          commitmentState: null,
        },
        {
          kind: 'input_tokens',
          quantity: 100,
          costAmount: null,
          measurementClass: 'provider_reported',
        },
        {
          kind: 'cached_input_tokens',
          quantity: 30,
          costAmount: null,
          measurementClass: 'provider_reported',
        },
        {
          kind: 'uncached_input_tokens',
          quantity: 70,
          costAmount: null,
          measurementClass: 'provider_reported',
        },
        {
          kind: 'output_tokens',
          quantity: 5,
          costAmount: null,
          measurementClass: 'provider_reported',
        },
      ],
    });
    expect(report.commitments).toEqual({
      outstanding: 0,
      uncertain: 0.2,
      settledEstimated: 0.4,
    });
    expect(report.cost).toEqual({ amount: 0.01, label: 'calculated' });
    expect(report.estimatedUsd).toBe(0.05);
    expect(report.providerReportedUsd).toBe(0.02);
    expect(report.tokens).toBe('105');
    expect(report.costPerVerifiedSuccess).toBeNull();
    expect(JSON.stringify(report)).not.toMatch(/charged|billed/i);
  });

  it('keeps settled reservations out of spend and counts the settled actual against the ceiling', () => {
    const report = buildCoreReport({
      ...window,
      requests: 2,
      executions: [],
      usage: [
        {
          kind: 'reservation',
          quantity: 1,
          costAmount: 0.042702,
          measurementClass: 'estimated',
          commitmentState: 'settled',
          executionId: 'cx_a',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.001466,
          measurementClass: 'calculated',
          commitmentState: 'settled',
          callSequence: 1,
          executionId: 'cx_a',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.023828,
          measurementClass: 'unavailable',
          commitmentState: 'uncertain',
          callSequence: 1,
          executionId: 'cx_b',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.04,
          measurementClass: 'estimated',
          commitmentState: 'released',
          callSequence: 1,
          executionId: 'cx_c',
        },
        {
          kind: 'reservation',
          quantity: 2,
          costAmount: Number.NaN,
          measurementClass: 'estimated',
          commitmentState: 'settled',
          executionId: 'cx_a',
        },
      ],
    });
    expect(report.spend.actualUsd).toBeCloseTo(0.001466, 9);
    expect(report.spend.settledReservationUsd).toBeCloseTo(0.042702, 9);
    expect(report.spend.uncertainUsd).toBeCloseTo(0.023828, 9);
    expect(report.spend.outstandingUsd).toBe(0);
    // Settled actual plus the unlinked uncertain commitment; the settled reservation,
    // released and NaN rows stay out.
    expect(report.spend.countedAgainstCeilingUsd).toBeCloseTo(0.025294, 9);
    expect(report.spend.actualUsd).toBeLessThan(report.spend.countedAgainstCeilingUsd);
  });

  it('keeps a legacy calculated_cost row and an unlinked settled reservation on the commitment', () => {
    const report = buildCoreReport({
      ...window,
      requests: 1,
      executions: [],
      usage: [
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.05,
          measurementClass: 'estimated',
          commitmentState: 'settled',
        },
        {
          kind: 'calculated_cost',
          quantity: null,
          costAmount: 0.01,
          measurementClass: 'calculated',
          commitmentState: null,
        },
      ],
    });
    expect(report.commitments.settledEstimated).toBe(0.05);
    expect(report.cost).toEqual({ amount: 0.01, label: 'calculated' });
    expect(report.estimatedUsd).toBeNull();
    expect(report.providerReportedUsd).toBeNull();
  });

  it('leaves provider-reported cost empty when the provider did not include one', () => {
    const report = buildCoreReport({
      ...window,
      requests: 0,
      executions: [],
      usage: [
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.03,
          measurementClass: 'estimated',
          commitmentState: 'settled',
          callSequence: 1,
        },
        {
          kind: 'reservation',
          quantity: 1,
          costAmount: 0.2,
          measurementClass: 'estimated',
          commitmentState: 'settled',
        },
      ],
    });
    expect(report.providerReportedUsd).toBeNull();
    expect(report.estimatedUsd).toBe(0.03);
    expect(report.cost).toBe('n/a');
    expect(report.commitments.settledEstimated).toBe(0.2);
  });

  it('pairs a reservation with its own execution when every execution uses call 1', () => {
    const call = (
      executionId: string,
      kind: string,
      costAmount: number,
      extra: Record<string, unknown> = {},
    ) => ({
      kind,
      quantity: kind === 'reservation' ? 1 : null,
      costAmount,
      measurementClass: 'estimated' as const,
      commitmentState: 'outstanding' as string | null,
      callSequence: kind === 'reservation' ? null : 1,
      executionId,
      ...extra,
    });
    const report = buildCoreReport({
      ...window,
      requests: 4,
      executions: [],
      usage: [
        call('ex-a', 'ai_cost_commitment', 0.4, { commitmentState: 'outstanding' }),
        call('ex-b', 'ai_cost_commitment', 0.3, {
          commitmentState: 'uncertain',
          measurementClass: 'unavailable',
        }),
        call('ex-c', 'reservation', 0.2, { commitmentState: 'settled' }),
        call('ex-c', 'ai_cost_commitment', 0.01, {
          commitmentState: 'settled',
          measurementClass: 'calculated',
        }),
        call('ex-d', 'ai_cost_commitment', 0.05, { commitmentState: 'settled' }),
      ],
    });
    expect(report.commitments).toEqual({
      outstanding: 0.4,
      uncertain: 0.3,
      settledEstimated: 0.25,
    });
    expect(report.cost).toEqual({ amount: 0.01, label: 'calculated' });
    expect(report.estimatedUsd).toBeNull();
  });

  it('keeps a legacy settled commitment as a reservation when another execution reused call 1', () => {
    const report = buildCoreReport({
      ...window,
      requests: 2,
      executions: [],
      usage: [
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.05,
          measurementClass: 'estimated',
          commitmentState: 'settled',
          callSequence: 1,
          executionId: 'legacy',
        },
        {
          kind: 'reservation',
          quantity: 1,
          costAmount: 0.2,
          measurementClass: 'estimated',
          commitmentState: 'settled',
          executionId: 'other',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.01,
          measurementClass: 'calculated',
          commitmentState: 'settled',
          callSequence: 1,
          executionId: 'other',
        },
      ],
    });
    expect(report.commitments.settledEstimated).toBe(0.25);
    expect(report.estimatedUsd).toBeNull();
    expect(report.cost).toEqual({ amount: 0.01, label: 'calculated' });
  });

  it('does not count a legacy calculated_cost twice after that execution gained a reservation', () => {
    const report = buildCoreReport({
      ...window,
      requests: 1,
      executions: [],
      usage: [
        {
          kind: 'reservation',
          quantity: 1,
          costAmount: 0.3,
          measurementClass: 'estimated',
          commitmentState: 'uncertain',
          executionId: 'ex',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.04,
          measurementClass: 'calculated',
          commitmentState: 'uncertain',
          callSequence: 1,
          executionId: 'ex',
        },
        {
          kind: 'calculated_cost',
          quantity: null,
          costAmount: 0.04,
          measurementClass: 'calculated',
          commitmentState: null,
          executionId: 'ex',
        },
      ],
    });
    expect(report.cost).toEqual({ amount: 0.04, label: 'calculated' });
    expect(report.commitments.uncertain).toBe(0.3);
  });
});
