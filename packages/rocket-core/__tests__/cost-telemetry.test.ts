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
});
