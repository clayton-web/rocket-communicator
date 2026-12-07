import type { CoreStatus } from './execution.js';
import { CORE_STATUSES } from './execution.js';

export type MeasurementClass = 'provider_reported' | 'calculated' | 'estimated' | 'unavailable';

export interface ReportExecutionRow {
  status: CoreStatus;
  outcomeKind: string | null;
  errorClass: string | null;
  durationMs: number | null;
}

export interface ReportUsageRow {
  kind: string;
  quantity: number | null;
  costAmount: number | null;
  measurementClass: MeasurementClass;
  commitmentState?: string | null;
}

export interface CoreReport {
  from: string;
  to: string;
  requests: number;
  executionsByStatus: Record<CoreStatus, number>;
  outcomes: Record<string, number>;
  errors: Record<string, number>;
  tokens: string;
  tokenDetail: string;
  cost: 'n/a' | { amount: number; label: 'calculated' };
  /** Conservative commitments. Not added into calculated cost. */
  commitments: { outstanding: number; uncertain: number; settledEstimated: number };
  /** Calculated cost divided by verified_read_back rows. Null when either side is missing. */
  costPerVerifiedSuccess: number | null;
  elapsedMs: number;
  measurementClasses: MeasurementClass[];
  missingDataCount: number;
  /**
   * Authoritative context is reconstructable from references.
   * Ephemeral observations are discarded. The full historical model input is not.
   */
  context: {
    reconstructable: 'authoritative-references-only';
    historicalModelInput: 'not-reconstructable';
    ephemeralObservations: 'discarded';
  };
}

function emptyStatuses(): Record<CoreStatus, number> {
  return {
    pending: 0,
    running: 0,
    awaiting_approval: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    outcome_uncertain: 0,
  };
}

function sortedCounts(keys: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const key of [...keys].sort()) {
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * Deterministic report over already-loaded Core rows. No clock, no I/O, no AI.
 * A calculated amount is labeled "calculated" and is never a charge.
 */
export function buildCoreReport(input: {
  from: string;
  to: string;
  requests: number;
  executions: readonly ReportExecutionRow[];
  usage: readonly ReportUsageRow[];
}): CoreReport {
  const executionsByStatus = emptyStatuses();
  const outcomeKeys: string[] = [];
  const errorKeys: string[] = [];
  let elapsedMs = 0;
  let verified = 0;
  for (const row of input.executions) {
    if (CORE_STATUSES.includes(row.status)) {
      executionsByStatus[row.status] += 1;
    }
    if (row.outcomeKind === 'verified_read_back') {
      verified += 1;
    }
    if (row.outcomeKind) {
      outcomeKeys.push(row.outcomeKind);
    }
    if (row.errorClass) {
      errorKeys.push(row.errorClass);
    }
    elapsedMs += row.durationMs ?? 0;
  }

  const classes = new Set<MeasurementClass>();
  let missingDataCount = 0;
  let calculated = 0;
  let sawCalculated = false;
  let outstanding = 0;
  let uncertain = 0;
  let settledEstimated = 0;
  let providerTokens: number | null = null;
  for (const row of input.usage) {
    classes.add(row.measurementClass);
    if (
      row.measurementClass === 'unavailable' ||
      (row.quantity === null && row.costAmount === null)
    ) {
      missingDataCount += 1;
    }
    if (row.kind === 'ai_cost_commitment' && row.costAmount !== null) {
      if (row.commitmentState === 'outstanding') outstanding += row.costAmount;
      else if (row.commitmentState === 'uncertain') uncertain += row.costAmount;
      else if (row.commitmentState === 'settled') settledEstimated += row.costAmount;
    } else if (row.measurementClass === 'calculated' && row.costAmount !== null) {
      sawCalculated = true;
      calculated += row.costAmount;
    }
    if (
      (row.kind === 'input_tokens' || row.kind === 'output_tokens') &&
      row.measurementClass === 'provider_reported' &&
      row.quantity !== null
    ) {
      providerTokens = (providerTokens ?? 0) + row.quantity;
    }
  }

  const measurementClasses = [...classes].sort();
  return {
    from: input.from,
    to: input.to,
    requests: input.requests,
    executionsByStatus,
    outcomes: sortedCounts(outcomeKeys),
    errors: sortedCounts(errorKeys),
    tokens: providerTokens === null ? 'n/a' : String(providerTokens),
    tokenDetail:
      providerTokens !== null
        ? 'provider_reported'
        : input.usage.some(
              (row) =>
                (row.kind === 'input_tokens' || row.kind === 'output_tokens') &&
                row.measurementClass === 'estimated' &&
                row.quantity !== null,
            )
          ? 'estimated'
          : 'n/a (deterministic)',
    cost: sawCalculated ? { amount: calculated, label: 'calculated' } : 'n/a',
    commitments: { outstanding, uncertain, settledEstimated },
    costPerVerifiedSuccess: sawCalculated && verified > 0 ? calculated / verified : null,
    elapsedMs,
    measurementClasses,
    missingDataCount,
    context: {
      reconstructable: 'authoritative-references-only',
      historicalModelInput: 'not-reconstructable',
      ephemeralObservations: 'discarded',
    },
  };
}
