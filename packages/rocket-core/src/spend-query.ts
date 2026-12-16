/**
 * Conversational spend answers and SQL over the same table.
 * Conversational totals and the by-model / by-capability queries report settled
 * usage cost. Limit checks use durableSpendSql: a settled call counts its actual
 * cost, and an outstanding or uncertain call counts its reservation.
 */

import { utcMonthWindow } from './spend.js';

export const COUNTED_SPEND_STATES = ['outstanding', 'settled', 'uncertain'] as const;
export type CountedSpendState = (typeof COUNTED_SPEND_STATES)[number];

export type LedgerCommitmentState = CountedSpendState | 'released';

export interface SpendLedgerRow {
  readonly id: string;
  readonly taskId: string;
  readonly slot: number;
  readonly provider: string;
  readonly model: string;
  readonly capability: string;
  readonly callSequence: number;
  readonly inputTokens: number;
  /** Null when the provider did not report a cached-input count. Zero is a report. */
  readonly cachedInputTokens: number | null;
  readonly outputTokens: number;
  readonly durationMs: number;
  readonly costNano: number;
  /**
   * Maximum reserved before the call. Stays put when `costNano` becomes the
   * settled actual or estimated amount. Absent on rows written before this field.
   */
  readonly reservationNano?: number;
  readonly pricingVersion: string;
  readonly measurement: 'actual' | 'estimated';
  /** Provider-included cost, or null when the response did not report one. */
  readonly providerReportedUsd: number | null;
  readonly state: LedgerCommitmentState;
  readonly recordedAtMs: number;
  readonly refusal: 'provider_billing_limit' | null;
}

export type SpendQuestion =
  | { readonly kind: 'month' }
  | { readonly kind: 'by_model' }
  | { readonly kind: 'by_capability' }
  | { readonly kind: 'last_task' };

export interface SpendAnswer {
  readonly text: string;
  readonly totalNano: number;
  readonly byKey: Readonly<Record<string, number>>;
}

function counted(row: SpendLedgerRow): boolean {
  return row.state === 'outstanding' || row.state === 'settled' || row.state === 'uncertain';
}

function monthBounds(nowMs: number): { start: number; end: number } {
  const window = utcMonthWindow(new Date(nowMs));
  return { start: window.start.getTime(), end: window.end.getTime() };
}

function inMonth(row: SpendLedgerRow, nowMs: number): boolean {
  const bounds = monthBounds(nowMs);
  return row.recordedAtMs >= bounds.start && row.recordedAtMs < bounds.end;
}

function sum(rows: readonly SpendLedgerRow[]): number {
  let total = 0;
  for (const row of rows) total += row.costNano;
  return total;
}

function formatUsd(nano: number): string {
  const sign = nano < 0 ? '-' : '';
  const absolute = Math.abs(nano);
  const dollars = Math.floor(absolute / 1_000_000_000);
  const fraction = String(absolute % 1_000_000_000)
    .padStart(9, '0')
    .replace(/0+$/, '');
  return fraction.length === 0 ? `${sign}$${dollars}` : `${sign}$${dollars}.${fraction}`;
}

function grouped(
  rows: readonly SpendLedgerRow[],
  keyOf: (row: SpendLedgerRow) => string,
): SpendAnswer {
  const byKey: Record<string, number> = {};
  for (const row of rows) {
    const key = keyOf(row);
    byKey[key] = (byKey[key] ?? 0) + row.costNano;
  }
  const keys = Object.keys(byKey).sort();
  const ordered: Record<string, number> = {};
  const parts: string[] = [];
  let total = 0;
  for (const key of keys) {
    const amount = byKey[key] ?? 0;
    ordered[key] = amount;
    total += amount;
    parts.push(`${key} ${formatUsd(amount)}`);
  }
  return { text: parts.join('; '), totalNano: total, byKey: ordered };
}

/** Typed filters. This is the conversational path. */
export function conversationalSpend(
  rows: readonly SpendLedgerRow[],
  question: SpendQuestion,
  nowMs: number,
): SpendAnswer {
  const countedRows = rows.filter(counted);
  if (question.kind === 'last_task') {
    const latest = [...countedRows].sort((left, right) => {
      if (left.recordedAtMs !== right.recordedAtMs) return right.recordedAtMs - left.recordedAtMs;
      return left.taskId < right.taskId ? 1 : left.taskId > right.taskId ? -1 : 0;
    })[0];
    if (!latest) return { text: 'Last task: none', totalNano: 0, byKey: {} };
    const mine = countedRows.filter((row) => row.taskId === latest.taskId);
    const totalNano = sum(mine);
    return {
      text: `Last task ${latest.taskId}: ${formatUsd(totalNano)}`,
      totalNano,
      byKey: { [latest.taskId]: totalNano },
    };
  }
  const monthRows = countedRows.filter((row) => inMonth(row, nowMs));
  if (question.kind === 'month') {
    const totalNano = sum(monthRows);
    return {
      text: `Spend this month: ${formatUsd(totalNano)}`,
      totalNano,
      byKey: { month: totalNano },
    };
  }
  if (question.kind === 'by_model') {
    const answer = grouped(monthRows, (row) => `${row.provider}/${row.model}`);
    return { ...answer, text: `Spend by model: ${answer.text || 'none'}` };
  }
  const answer = grouped(monthRows, (row) => row.capability);
  return { ...answer, text: `Spend by capability: ${answer.text || 'none'}` };
}

const COUNTED_STATES = `commitment_state IN ('outstanding', 'settled', 'uncertain')`;
/**
 * After settle, the commitment's cost_amount is the actual usage cost and a
 * reservation row (commitment_state 'settled') keeps the upper bound for
 * reporting. A reconciled uncertain call also has a reservation row, with
 * commitment_state 'uncertain'. quantity on the reservation row is the call
 * sequence it belongs to.
 */
const RESERVATION_FOR_CALL = `EXISTS (
            SELECT 1 FROM core_usage_record AS reservation_row
            WHERE reservation_row.execution_id = core_usage_record.execution_id
              AND reservation_row.organization_id = core_usage_record.organization_id
              AND reservation_row.kind = 'reservation'
              AND reservation_row.quantity = core_usage_record.call_sequence
          )`;
/**
 * What the task and month ceilings count. Each call contributes exactly one row:
 * - settled with a reservation row: the commitment, which holds the actual cost;
 * - uncertain and reconciled: the reservation row, at the reserved amount,
 *   because the provider may still have billed the full call;
 * - outstanding, unreconciled uncertain, or legacy settled without a reservation
 *   row: the commitment, which still holds the reserved amount.
 * A reservation row in state 'settled' is not counted, so a settled call is not
 * counted twice. A reservation row with no state stays counted (conservative).
 * Released commitments and legacy calculated_cost rows are not counted.
 */
const ENFORCED_KIND = `(
            (
              kind = 'reservation'
              AND commitment_state IS DISTINCT FROM 'settled'
            )
            OR (
              kind = 'ai_cost_commitment'
              AND ${COUNTED_STATES}
              AND NOT ${RESERVATION_FOR_CALL}
            )
            OR (
              kind = 'ai_cost_commitment'
              AND commitment_state = 'settled'
              AND ${RESERVATION_FOR_CALL}
            )
          )`;
/**
 * Postgres orders NaN above every finite value, including infinity.
 * A finite non-negative cost is therefore strictly below infinity.
 * Null, negative, NaN, and infinite costs stay out of every sum.
 */
const FINITE_NONNEG_COST = `cost_amount >= 0 AND cost_amount < 'Infinity'::double precision`;
const MALFORMED_COST = `(
            cost_amount IS NULL
            OR cost_amount < 0
            OR cost_amount >= 'Infinity'::double precision
          )`;

/** Sum in numeric so a pair of finite 1e308 rows becomes NULL instead of Infinity. */
function overflowSafeSum(filter: string): string {
  return `CASE
      WHEN COALESCE(SUM(cost_amount::numeric) FILTER (WHERE ${filter}), 0) > 1e308::numeric THEN NULL
      ELSE COALESCE(SUM(cost_amount::numeric) FILTER (WHERE ${filter}), 0)::float8
    END`;
}

/**
 * One row of task, organization-month, and global-month totals from core_usage_record.
 * $1 is a JSON array of execution ids. $2 is the organization id.
 * $3 and $4 are the UTC month bounds. A missing or non-numeric column is not zero.
 * A negative or non-finite cost is malformed only for the organization that
 * owns it. Other organizations' sums skip that row, so it cannot refuse them.
 */
export function durableSpendSql(): string {
  return `
    SELECT
      COUNT(*) FILTER (
        WHERE ${ENFORCED_KIND}
          AND ${MALFORMED_COST}
          AND (
            execution_id IN (SELECT jsonb_array_elements_text($1::jsonb))
            OR (
              organization_id = $2
              AND recorded_at >= $3::timestamptz
              AND recorded_at < $4::timestamptz
            )
          )
      )::int AS malformed_count,
      ${overflowSafeSum(`
          ${ENFORCED_KIND}
          AND ${FINITE_NONNEG_COST}
          AND execution_id IN (SELECT jsonb_array_elements_text($1::jsonb))
      `)} AS task_usd,
      ${overflowSafeSum(`
          ${ENFORCED_KIND}
          AND ${FINITE_NONNEG_COST}
          AND organization_id = $2
          AND recorded_at >= $3::timestamptz
          AND recorded_at < $4::timestamptz
      `)} AS organization_month_usd,
      ${overflowSafeSum(`
          ${ENFORCED_KIND}
          AND ${FINITE_NONNEG_COST}
          AND recorded_at >= $3::timestamptz
          AND recorded_at < $4::timestamptz
      `)} AS global_month_usd
    FROM core_usage_record
  `;
}

/**
 * Mixes reserved and actual amounts: an outstanding or legacy settled commitment
 * still holds the reservation, while a settled call that has a reservation row
 * holds the actual cost. Reservation rows themselves are not included, so this
 * is not the limit total. The same model at two providers does not collapse.
 */
export function durableSpendByModelSql(): string {
  return `
    SELECT e.model_provider AS provider, e.model_id AS model,
           ${overflowSafeSum(`
             u.kind = 'ai_cost_commitment'
             AND u.commitment_state IN ('outstanding', 'settled', 'uncertain')
             AND u.cost_amount >= 0
             AND u.cost_amount < 'Infinity'::double precision
             AND u.recorded_at >= $1::timestamptz
             AND u.recorded_at < $2::timestamptz
           `)} AS total
    FROM core_usage_record AS u
    JOIN core_execution AS e ON e.id = u.execution_id
    WHERE u.kind = 'ai_cost_commitment'
      AND u.commitment_state IN ('outstanding', 'settled', 'uncertain')
      AND u.cost_amount >= 0
      AND u.cost_amount < 'Infinity'::double precision
      AND u.recorded_at >= $1::timestamptz
      AND u.recorded_at < $2::timestamptz
    GROUP BY e.model_provider, e.model_id
    ORDER BY e.model_provider, e.model_id
  `;
}

/**
 * Same mix as the by-model query: outstanding and legacy settled rows contribute
 * the reservation, and settled rows that have been replaced contribute the actual.
 * Reservation rows are not included.
 */
export function durableSpendByCapabilitySql(): string {
  return `
    SELECT r.workflow_id AS capability,
           ${overflowSafeSum(`
             u.kind = 'ai_cost_commitment'
             AND u.commitment_state IN ('outstanding', 'settled', 'uncertain')
             AND u.cost_amount >= 0
             AND u.cost_amount < 'Infinity'::double precision
             AND u.recorded_at >= $1::timestamptz
             AND u.recorded_at < $2::timestamptz
           `)} AS total
    FROM core_usage_record AS u
    JOIN core_execution AS e ON e.id = u.execution_id
    JOIN core_request AS r ON r.id = e.request_id
    WHERE u.kind = 'ai_cost_commitment'
      AND u.commitment_state IN ('outstanding', 'settled', 'uncertain')
      AND u.cost_amount >= 0
      AND u.cost_amount < 'Infinity'::double precision
      AND u.recorded_at >= $1::timestamptz
      AND u.recorded_at < $2::timestamptz
    GROUP BY r.workflow_id
    ORDER BY r.workflow_id
  `;
}

export interface DurableSpendTotals {
  readonly taskUsd: number;
  readonly organizationMonthUsd: number;
  readonly globalMonthUsd: number;
}

function readAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'bigint' && value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  if (typeof value === 'string' && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

/**
 * The SQL result object. A missing row, a missing column, or a non-numeric
 * total is malformed. It is never treated as zero.
 */
export function parseDurableSpendRow(
  row: unknown,
): { ok: true; totals: DurableSpendTotals } | { ok: false; reason: 'malformed' } {
  if (row === null || row === undefined || typeof row !== 'object') {
    return { ok: false, reason: 'malformed' };
  }
  const record = row as Record<string, unknown>;
  const malformed = readAmount(record.malformed_count);
  if (malformed === null || !Number.isInteger(malformed) || malformed > 0) {
    return { ok: false, reason: 'malformed' };
  }
  const taskUsd = readAmount(record.task_usd);
  const organizationMonthUsd = readAmount(record.organization_month_usd);
  const globalMonthUsd = readAmount(record.global_month_usd);
  if (taskUsd === null || organizationMonthUsd === null || globalMonthUsd === null) {
    return { ok: false, reason: 'malformed' };
  }
  return { ok: true, totals: { taskUsd, organizationMonthUsd, globalMonthUsd } };
}
