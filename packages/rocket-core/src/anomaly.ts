/**
 * Unusual-spend notices. They are notifications, not caps, and they never block.
 */

import { NANO_PER_USD } from './pricing.js';

export interface AnomalySettings {
  readonly capabilityMultiple: number;
  readonly capabilitySamples: number;
  readonly trailingMultiple: number;
  readonly trailingDays: number;
  readonly singleTaskUsd: number;
}

export const DEFAULT_ANOMALY: AnomalySettings = {
  capabilityMultiple: 3,
  capabilitySamples: 10,
  trailingMultiple: 3,
  trailingDays: 7,
  singleTaskUsd: 5,
};

export interface SettledTaskCost {
  readonly taskId: string;
  readonly capability: string;
  readonly costNano: number;
  readonly recordedAtMs: number;
}

export interface SpendNotice {
  readonly rule: 'capability_median' | 'trailing_daily' | 'single_task';
  readonly taskId: string | null;
  readonly message: string;
  readonly blocks: false;
}

const DAY_MS = 86_400_000;

function utcDayStart(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function daySum(tasks: readonly SettledTaskCost[], start: number): number {
  let total = 0;
  for (const task of tasks) {
    if (task.recordedAtMs >= start && task.recordedAtMs < start + DAY_MS) total += task.costNano;
  }
  return total;
}

/**
 * Capability samples are other settled tasks of the same capability.
 * The trailing window is the previous N UTC days, each day included even at zero.
 */
export function unusualSpendNotices(
  tasks: readonly SettledTaskCost[],
  nowMs: number,
  settings: AnomalySettings = DEFAULT_ANOMALY,
): readonly SpendNotice[] {
  const notices: SpendNotice[] = [];
  const ordered = [...tasks].sort((left, right) => {
    if (left.recordedAtMs !== right.recordedAtMs) return left.recordedAtMs - right.recordedAtMs;
    return left.taskId < right.taskId ? -1 : left.taskId > right.taskId ? 1 : 0;
  });
  for (const task of ordered) {
    const samples = ordered
      .filter(
        (other) =>
          other.capability === task.capability &&
          other.taskId !== task.taskId &&
          other.recordedAtMs <= task.recordedAtMs,
      )
      .map((other) => other.costNano)
      .sort((left, right) => left - right);
    if (
      samples.length >= settings.capabilitySamples &&
      task.costNano > settings.capabilityMultiple * median(samples)
    ) {
      notices.push({
        rule: 'capability_median',
        taskId: task.taskId,
        message: `Unusual spend: task ${task.taskId} is more than ${settings.capabilityMultiple}× the ${task.capability} median`,
        blocks: false,
      });
    }
    if (task.costNano > settings.singleTaskUsd * NANO_PER_USD) {
      notices.push({
        rule: 'single_task',
        taskId: task.taskId,
        message: `Unusual spend: task ${task.taskId} passed $${settings.singleTaskUsd}`,
        blocks: false,
      });
    }
  }
  const today = utcDayStart(nowMs);
  let trailing = 0;
  for (let age = settings.trailingDays; age >= 1; age -= 1) {
    trailing += daySum(tasks, today - age * DAY_MS);
  }
  const average = settings.trailingDays === 0 ? 0 : trailing / settings.trailingDays;
  const todaySum = daySum(tasks, today);
  if (settings.trailingDays > 0 && todaySum > settings.trailingMultiple * average) {
    const latest = ordered.filter(
      (task) => task.recordedAtMs >= today && task.recordedAtMs < today + DAY_MS,
    );
    const taskId = latest.length === 0 ? null : (latest[latest.length - 1]?.taskId ?? null);
    notices.push({
      rule: 'trailing_daily',
      taskId,
      message: `Unusual spend: today is more than ${settings.trailingMultiple}× the trailing ${settings.trailingDays}-day daily average`,
      blocks: false,
    });
  }
  return notices;
}
