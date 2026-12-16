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
  /** Commitment rows. Reservation rows store the same number in quantity. */
  callSequence?: number | null;
  /** Required to pair a commitment with its reservation. Call sequences repeat per execution. */
  executionId?: string | null;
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
  /** Settled usage cost priced locally, not from provider-reported tokens. */
  estimatedUsd: number | null;
  /** Cost figure included on the provider response. Null when the provider omitted it. */
  providerReportedUsd: number | null;
  /** Conservative commitments. Not added into calculated or estimated usage cost. */
  commitments: { outstanding: number; uncertain: number; settledEstimated: number };
  /**
   * Spend view. A settled reservation is a worst-case hold, never spend, so it is
   * reported apart from the actual cost. `countedAgainstCeilingUsd` uses the same
   * rule as `durableSpendSql` (the task and month ceilings).
   */
  spend: CoreReportSpend;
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

export interface CoreReportSpend {
  /** Settled actual usage cost: calculated plus locally estimated actuals. */
  actualUsd: number;
  /** Reserved for calls still in flight. */
  outstandingUsd: number;
  /** Calls whose outcome is unknown. They may or may not have been billed. */
  uncertainUsd: number;
  /** Worst-case holds whose call has settled to an actual. Not spend. */
  settledReservationUsd: number;
  /**
   * What the spend ceilings count (durableSpendSql): settled calls at their actual
   * cost, outstanding and uncertain calls at their reservation, each call once.
   */
  countedAgainstCeilingUsd: number;
}

const CEILING_COUNTED_STATES = new Set(['outstanding', 'settled', 'uncertain']);

/** Matches FINITE_NONNEG_COST in spend-query.ts. Other amounts stay out of every sum. */
function ceilingAmount(amount: number | null): number | null {
  return amount !== null && Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/** Call sequences are reused by every execution, so the pair is the identity. */
function reservationKey(executionId: string | null | undefined, callSequence: number): string {
  return `${executionId ?? ''}:${callSequence}`;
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
 * A calculated amount is labeled "calculated" and is never a provider-reported cost.
 * Headline tokens are provider-reported input plus output. Cached and uncached
 * input rows are not added again.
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
  let estimatedUsd = 0;
  let sawEstimated = false;
  let providerReportedUsd = 0;
  let sawProviderReported = false;
  let outstanding = 0;
  let uncertain = 0;
  let settledEstimated = 0;
  let providerTokens: number | null = null;
  let settledReservation = 0;
  let countedAgainstCeiling = 0;
  const reservedCalls = new Set<string>();
  const executionsWithReservation = new Set<string>();
  for (const row of input.usage) {
    if (row.kind === 'reservation' && typeof row.quantity === 'number') {
      reservedCalls.add(reservationKey(row.executionId, row.quantity));
      if (row.executionId) executionsWithReservation.add(row.executionId);
    }
  }
  for (const row of input.usage) {
    classes.add(row.measurementClass);
    if (
      row.measurementClass === 'unavailable' ||
      (row.quantity === null && row.costAmount === null)
    ) {
      missingDataCount += 1;
    }
    const amount = row.costAmount;
    const ceiling = ceilingAmount(amount);
    const reservedCall =
      row.kind === 'ai_cost_commitment' &&
      typeof row.callSequence === 'number' &&
      reservedCalls.has(reservationKey(row.executionId, row.callSequence));
    if (row.kind === 'reservation' && ceiling !== null) {
      if (row.commitmentState === 'settled') settledReservation += ceiling;
      else countedAgainstCeiling += ceiling;
    } else if (
      row.kind === 'ai_cost_commitment' &&
      ceiling !== null &&
      (reservedCall
        ? row.commitmentState === 'settled'
        : CEILING_COUNTED_STATES.has(row.commitmentState ?? ''))
    ) {
      countedAgainstCeiling += ceiling;
    }
    if (row.kind === 'reservation' && amount !== null) {
      if (row.commitmentState === 'outstanding') outstanding += amount;
      else if (row.commitmentState === 'uncertain') uncertain += amount;
      else settledEstimated += amount;
    } else if (row.kind === 'ai_cost_commitment' && amount !== null) {
      const linked =
        typeof row.callSequence === 'number' &&
        reservedCalls.has(reservationKey(row.executionId, row.callSequence));
      if (row.measurementClass === 'calculated') {
        sawCalculated = true;
        calculated += amount;
      } else if (
        linked &&
        row.measurementClass === 'estimated' &&
        (row.commitmentState === 'settled' || row.commitmentState === 'uncertain')
      ) {
        sawEstimated = true;
        estimatedUsd += amount;
      } else if (!linked) {
        if (row.commitmentState === 'outstanding') outstanding += amount;
        else if (row.commitmentState === 'uncertain') uncertain += amount;
        else if (row.commitmentState === 'settled') settledEstimated += amount;
      }
    } else if (row.kind === 'calculated_cost' && amount !== null) {
      // A legacy reconcile stored the actual here. Skip it once this execution
      // also has a reservation, or the actual would be counted twice.
      if (!(row.executionId && executionsWithReservation.has(row.executionId))) {
        sawCalculated = true;
        calculated += amount;
      }
    } else if (row.kind === 'provider_reported_cost' && amount !== null) {
      sawProviderReported = true;
      providerReportedUsd += amount;
    } else if (row.measurementClass === 'calculated' && amount !== null) {
      sawCalculated = true;
      calculated += amount;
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
    estimatedUsd: sawEstimated ? estimatedUsd : null,
    providerReportedUsd: sawProviderReported ? providerReportedUsd : null,
    commitments: { outstanding, uncertain, settledEstimated },
    spend: {
      actualUsd: (sawCalculated ? calculated : 0) + (sawEstimated ? estimatedUsd : 0),
      outstandingUsd: outstanding,
      uncertainUsd: uncertain,
      settledReservationUsd: settledReservation,
      countedAgainstCeilingUsd: countedAgainstCeiling,
    },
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
