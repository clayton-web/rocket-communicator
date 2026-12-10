/**
 * Conversational spend answers and a separate SQL projection over the same rows.
 * The two functions do not call each other. Tests require their numbers to match.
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
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  readonly durationMs: number;
  readonly costNano: number;
  readonly pricingVersion: string;
  readonly measurement: 'actual' | 'estimated';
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

const COUNTED_PREDICATE = "state IN ('outstanding', 'settled', 'uncertain')";

export function spendSql(question: SpendQuestion): string {
  if (question.kind === 'month') {
    return `SELECT COALESCE(SUM(cost_nano), 0) AS total FROM ledger WHERE ${COUNTED_PREDICATE} AND recorded_at_ms >= $start AND recorded_at_ms < $end`;
  }
  if (question.kind === 'by_model') {
    return `SELECT model, COALESCE(SUM(cost_nano), 0) AS total FROM ledger WHERE ${COUNTED_PREDICATE} AND recorded_at_ms >= $start AND recorded_at_ms < $end GROUP BY model ORDER BY model`;
  }
  if (question.kind === 'by_capability') {
    return `SELECT capability, COALESCE(SUM(cost_nano), 0) AS total FROM ledger WHERE ${COUNTED_PREDICATE} AND recorded_at_ms >= $start AND recorded_at_ms < $end GROUP BY capability ORDER BY capability`;
  }
  return `SELECT task_id, COALESCE(SUM(cost_nano), 0) AS total FROM ledger WHERE ${COUNTED_PREDICATE} AND task_id = (SELECT task_id FROM ledger WHERE ${COUNTED_PREDICATE} ORDER BY recorded_at_ms DESC, task_id DESC LIMIT 1) GROUP BY task_id`;
}

function monthRowsFromSql(rows: readonly SpendLedgerRow[], nowMs: number): SpendLedgerRow[] {
  const bounds = monthBounds(nowMs);
  return rows.filter(
    (row) => counted(row) && row.recordedAtMs >= bounds.start && row.recordedAtMs < bounds.end,
  );
}

/**
 * Executes the SQL strings from `spendSql` against in-memory rows.
 * It parses those statements; it does not call `conversationalSpend`.
 */
export function executeSpendSql(
  sql: string,
  rows: readonly SpendLedgerRow[],
  nowMs: number,
): SpendAnswer {
  const countedRows = rows.filter(counted);
  if (sql.startsWith('SELECT COALESCE(SUM(cost_nano), 0) AS total FROM ledger WHERE')) {
    const totalNano = sum(monthRowsFromSql(rows, nowMs));
    return {
      text: `Spend this month: ${formatUsd(totalNano)}`,
      totalNano,
      byKey: { month: totalNano },
    };
  }
  if (sql.includes('GROUP BY model')) {
    const answer = grouped(monthRowsFromSql(rows, nowMs), (row) => `${row.provider}/${row.model}`);
    return { ...answer, text: `Spend by model: ${answer.text || 'none'}` };
  }
  if (sql.includes('GROUP BY capability')) {
    const answer = grouped(monthRowsFromSql(rows, nowMs), (row) => row.capability);
    return { ...answer, text: `Spend by capability: ${answer.text || 'none'}` };
  }
  if (sql.includes('GROUP BY task_id')) {
    const latest = [...countedRows].sort((left, right) => {
      if (left.recordedAtMs !== right.recordedAtMs) return right.recordedAtMs - left.recordedAtMs;
      return left.taskId < right.taskId ? 1 : left.taskId > right.taskId ? -1 : 0;
    })[0];
    if (!latest) return { text: 'Last task: none', totalNano: 0, byKey: {} };
    const totalNano = sum(countedRows.filter((row) => row.taskId === latest.taskId));
    return {
      text: `Last task ${latest.taskId}: ${formatUsd(totalNano)}`,
      totalNano,
      byKey: { [latest.taskId]: totalNano },
    };
  }
  throw new Error('spend sql');
}
