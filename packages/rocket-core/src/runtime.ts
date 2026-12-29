/**
 * One deterministic execution coordinator.
 * Slots are records on this object. There are no permanent sub-agents.
 * Consequential outcome rows belong to the durable writer. This module only
 * reads that status and refuses to overwrite a preserved outcome.
 */

import {
  DEFAULT_ANOMALY,
  unusualSpendNotices,
  type AnomalySettings,
  type SpendNotice,
} from './anomaly.js';
import { ACTION_BACKSTOP, ACTIVE_EXECUTION_BACKSTOP_MS } from './execution.js';
import { catalogPrice, NANO_PER_USD, nanoToUsd, priceUsage } from './pricing.js';
import {
  blankSignals,
  progressDecision,
  type ProgressAction,
  type ProgressSignals,
  type ProgressStep,
} from './progress.js';
import {
  dispositionForOperation,
  planPreserve,
  type OperationEvidence,
  type PlannedPreserve,
} from './consequential-ledger.js';
import {
  conversationalSpend,
  type DurableSpendTotals,
  type SpendAnswer,
  type SpendLedgerRow,
  type SpendQuestion,
} from './spend-query.js';
import { utcMonthWindow, withinSpendLimits, type SpendLimitConfig } from './spend.js';

export const DEFAULT_EXECUTION_SLOTS = 2;
export const LIVENESS_INTERVAL_MS = 30_000;
export const LIVENESS_STALE_MS = 90_000;
export const GUEST_SUBUID_COUNT = 64;
export const SLOT_UID_SPAN = 16;

export const PHONE_PROGRESS = 'Progress';
export const PHONE_OFFLINE = 'Execution computer is off';
export const PHONE_UNKNOWN = "Execution computer not responding — will start when it's back";
export const PROVIDER_BILLING_LIMIT = 'provider billing limit reached';

/** Matches execution_task_run.task_id, which is varchar(64). */
const TASK_ID = /^[A-Za-z0-9_.:~-]{1,64}$/;
const DEFAULT_RESERVATION_NANO = 1_000_000;

export function parseSlotCount(
  value: string | null | undefined,
): { ok: true; slots: 1 | 2 | 3 } | { ok: false; reason: 'slot_count' } {
  if (value === undefined || value === null || value.trim() === '') {
    return { ok: true, slots: DEFAULT_EXECUTION_SLOTS };
  }
  if (value === '1' || value === '2' || value === '3') {
    return { ok: true, slots: Number(value) as 1 | 2 | 3 };
  }
  return { ok: false, reason: 'slot_count' };
}

export interface SubordinateUidBlock {
  readonly slot: number;
  readonly hostStart: number;
  readonly count: number;
}

/** Slot k receives its own 16-id block inside the guest's 64-id subordinate range. */
export function subordinateUidBlock(
  slotIndex: number,
  subuidStart: number,
  subuidCount: number,
): SubordinateUidBlock {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 2) {
    throw new Error('slot');
  }
  if (!Number.isInteger(subuidStart) || subuidStart < 0) throw new Error('subuid');
  if (!Number.isInteger(subuidCount) || subuidCount < GUEST_SUBUID_COUNT) {
    throw new Error('subuid range is smaller than 64');
  }
  const hostStart = subuidStart + 1 + slotIndex * SLOT_UID_SPAN;
  if (hostStart + SLOT_UID_SPAN > subuidStart + subuidCount) {
    throw new Error('slot uid block exceeds subuid range');
  }
  return { slot: slotIndex, hostStart, count: SLOT_UID_SPAN };
}

export function slotWorkspacePaths(
  root: string,
  slot: number,
  taskId: string,
): { readonly profileDir: string; readonly runDir: string } {
  const base = `${root}/slot-${slot}/task-${taskId}`;
  return { profileDir: `${base}/profile`, runDir: `${base}/run` };
}

export function waitingPhone(running: number): string {
  const noun = running === 1 ? 'task' : 'tasks';
  return `Waiting — ${running} ${noun} running`;
}

export type PhoneSurface =
  | { readonly state: 'running'; readonly phone: typeof PHONE_PROGRESS; readonly taskId: string }
  | { readonly state: 'waiting'; readonly phone: string; readonly running: number }
  | { readonly state: 'idle'; readonly phone: null }
  | { readonly state: 'offline'; readonly phone: typeof PHONE_OFFLINE }
  | { readonly state: 'unknown'; readonly phone: typeof PHONE_UNKNOWN };

export function phoneHostState(input: {
  readonly nowMs: number;
  readonly lastLivenessAtMs: number | null;
  readonly gracefulStopAtMs: number | null;
  readonly busySlots: number;
  readonly slotCount: number;
  readonly waitingTasks: number;
  readonly activeTaskId: string | null;
}): PhoneSurface {
  if (input.gracefulStopAtMs !== null) return { state: 'offline', phone: PHONE_OFFLINE };
  const fresh =
    input.lastLivenessAtMs !== null && input.nowMs - input.lastLivenessAtMs <= LIVENESS_STALE_MS;
  if (!fresh) return { state: 'unknown', phone: PHONE_UNKNOWN };
  if (input.busySlots >= input.slotCount && input.waitingTasks > 0) {
    return { state: 'waiting', phone: waitingPhone(input.busySlots), running: input.busySlots };
  }
  if (input.busySlots > 0 && input.activeTaskId) {
    return { state: 'running', phone: PHONE_PROGRESS, taskId: input.activeTaskId };
  }
  return { state: 'idle', phone: null };
}

export type ConsequentialDisposition = 'dispatched' | 'completed_verified' | 'outcome_uncertain';

/**
 * The durable writer owns consequential rows. A preserved status is never replaced
 * by cancel, stop, or a second prepare. `outcome_uncertain` blocks a new dispatch.
 */
export interface ConsequentialOutcomePort {
  lookup(operationKey: string): ConsequentialDisposition | null;
  recordDispatch(
    operationKey: string,
  ): { ok: true; preserved: boolean } | { ok: false; reason: 'uncertain_open' };
  noteTerminal(
    operationKey: string,
    status: 'completed_verified' | 'outcome_uncertain',
  ): ConsequentialDisposition;
  recordUnconfirmed(operationKey: string): ConsequentialDisposition | null;
  /**
   * Cancel and emergency stop. A preserved dispatched, verified, or uncertain
   * outcome stays. Gate or ticket evidence is recorded as outcome_uncertain,
   * never as released.
   */
  preserve(
    operationKey: string,
    control: 'cancel' | 'emergency_stop',
  ): ConsequentialDisposition | null;
}

export function createMemoryConsequentialPort(): ConsequentialOutcomePort & {
  snapshot(): ReadonlyMap<string, ConsequentialDisposition>;
} {
  const statuses = new Map<string, ConsequentialDisposition>();
  return {
    lookup: (key) => statuses.get(key) ?? null,
    recordDispatch(key) {
      const current = statuses.get(key);
      if (current === 'outcome_uncertain') return { ok: false, reason: 'uncertain_open' };
      if (current === 'dispatched' || current === 'completed_verified') {
        return { ok: true, preserved: true };
      }
      statuses.set(key, 'dispatched');
      return { ok: true, preserved: false };
    },
    noteTerminal(key, status) {
      const current = statuses.get(key);
      if (current === 'completed_verified' || current === 'outcome_uncertain') return current;
      statuses.set(key, status);
      return status;
    },
    recordUnconfirmed(key) {
      const current = statuses.get(key);
      if (current === 'completed_verified' || current === 'outcome_uncertain') return current;
      if (current === 'dispatched') {
        statuses.set(key, 'outcome_uncertain');
        return 'outcome_uncertain';
      }
      return current ?? null;
    },
    preserve(key) {
      return statuses.get(key) ?? null;
    },
    snapshot: () => new Map(statuses),
  };
}

export interface PreserveCall {
  readonly operationKey: string;
  readonly control: 'cancel' | 'emergency_stop';
  readonly actions: readonly PlannedPreserve[];
}

/**
 * Decisions over durable evidence. The lookup key is the operation key.
 * A payload digest is not a key. preserve never writes released over gate
 * or ticket evidence.
 */
export function createEvidenceConsequentialPort(
  rows: readonly OperationEvidence[],
  nowMs: number,
): ConsequentialOutcomePort & {
  evidence(): readonly OperationEvidence[];
  pending(): readonly PreserveCall[];
  /** Union in rows loaded after construction. In-memory rows stay. */
  reloadEvidence(rows: readonly OperationEvidence[]): void;
} {
  const evidence = [...rows];
  const calls: PreserveCall[] = [];
  const lookup = (key: string) => dispositionForOperation(evidence, key, nowMs);
  return {
    lookup,
    recordDispatch(key) {
      const current = lookup(key);
      if (current === 'outcome_uncertain') return { ok: false, reason: 'uncertain_open' };
      if (current === 'dispatched' || current === 'completed_verified') {
        return { ok: true, preserved: true };
      }
      evidence.push({
        operationKey: key,
        actionId: '',
        kind: 'dispatched',
        digest: null,
        recordedAtMs: nowMs,
      });
      return { ok: true, preserved: false };
    },
    noteTerminal(key, status) {
      const current = lookup(key);
      if (current === 'completed_verified' || current === 'outcome_uncertain') return current;
      evidence.push({
        operationKey: key,
        actionId: evidence.find((row) => row.operationKey === key)?.actionId ?? '',
        kind: status,
        digest: null,
        recordedAtMs: nowMs,
      });
      return status;
    },
    recordUnconfirmed(key) {
      const current = lookup(key);
      if (current === 'completed_verified' || current === 'outcome_uncertain') return current;
      if (current === 'dispatched') {
        evidence.push({
          operationKey: key,
          actionId: evidence.find((row) => row.operationKey === key)?.actionId ?? '',
          kind: 'outcome_uncertain',
          digest: null,
          recordedAtMs: nowMs,
        });
        return 'outcome_uncertain';
      }
      return current;
    },
    preserve(key, control) {
      const actions = planPreserve(evidence, key);
      calls.push({ operationKey: key, control, actions });
      for (const action of actions) {
        evidence.push({
          operationKey: key,
          actionId: action.actionId,
          kind: action.outcome,
          digest: null,
          recordedAtMs: nowMs,
        });
      }
      return lookup(key);
    },
    evidence: () => evidence,
    pending: () => calls,
    reloadEvidence(incoming) {
      for (const row of incoming) {
        const known = evidence.some(
          (current) =>
            current.operationKey === row.operationKey &&
            current.actionId === row.actionId &&
            current.kind === row.kind &&
            current.recordedAtMs === row.recordedAtMs,
        );
        if (!known) evidence.push({ ...row });
      }
    },
  };
}

export interface ScriptedUsage {
  readonly inputTokens: number;
  /** Omit when the provider did not report cached input. Zero is a report, not the default. */
  readonly cachedInputTokens?: number;
  readonly outputTokens: number;
  readonly source: 'provider' | 'estimated';
  /** Set only when the provider response included a cost. Never derived from the price table. */
  readonly providerReportedUsd?: number | null;
  /** Built-in tool fees already priced in nano-dollars, such as web search calls. */
  readonly toolFeeNano?: number;
}

export interface ScriptedTurn {
  readonly action: ProgressAction | null;
  readonly signals: ProgressSignals;
  readonly usage?: ScriptedUsage;
  readonly activeMs?: number;
  readonly approval?: boolean;
  readonly billingRefusal?: boolean;
  readonly unknownOutcome?: boolean;
  readonly holdOutstanding?: boolean;
  readonly consequential?: {
    readonly key: string;
    readonly outcome?: 'dispatched' | 'completed_verified' | 'outcome_uncertain';
  };
}

export interface ExecutionTaskInput {
  readonly id: string;
  readonly capability: string;
  readonly provider?: string;
  readonly model?: string;
  readonly turns: readonly ScriptedTurn[];
  readonly baseline?: ProgressSignals;
  readonly reservationNano?: number;
}

export type RuntimeTaskStatus =
  'queued' | 'running' | 'awaiting_approval' | 'completed' | 'cancelled' | 'interrupted' | 'failed';

export interface TaskView {
  readonly id: string;
  readonly status: RuntimeTaskStatus;
  readonly slotIndex: number | null;
  readonly profileDir: string | null;
  readonly runDir: string | null;
  readonly uid: SubordinateUidBlock | null;
  readonly stopReason: string | null;
  readonly report: string | null;
  readonly actions: number;
  readonly activeMs: number;
  readonly excludedApprovalMs: number;
  readonly restartedFrom: string | null;
  readonly providerCalls: number;
  readonly cursor: number;
}

export interface SlotView {
  readonly index: number;
  readonly taskId: string | null;
  readonly uid: SubordinateUidBlock;
  readonly profileDir: string | null;
  readonly runDir: string | null;
}

export interface LivenessRecord {
  readonly workerId: string;
  readonly recordedAtMs: number;
  readonly gracefulStopAtMs: number | null;
  readonly slotCount: number;
  readonly busySlots: number;
  readonly waitingTasks: number;
}

export interface LedgerTransition {
  readonly id: string;
  readonly state: SpendLedgerRow['state'];
}

export interface DispatchNote {
  readonly taskId: string;
  readonly key: string;
}

export interface Step6ReservationInput {
  readonly taskId: string;
  readonly capability: string;
  readonly provider: string;
  readonly model: string;
  readonly reservationNano: number;
  readonly totals: DurableSpendTotals;
  readonly limits: SpendLimitConfig;
  readonly nowMs: number;
}

export interface Step6NoteInput {
  readonly taskId: string;
  readonly capability: string;
  readonly provider: string;
  readonly model: string;
  readonly status: 'failed' | 'cancelled';
  readonly reason: string;
  readonly report: string | null;
}

export interface ExecutionCoordinator {
  readonly workerId: string;
  readonly slotCount: number;
  permanentSubAgents(): readonly never[];
  submit(
    input: ExecutionTaskInput,
  ): { ok: true; status: RuntimeTaskStatus } | { ok: false; reason: string };
  cancel(taskId: string): { ok: true; status: RuntimeTaskStatus } | { ok: false; reason: string };
  stopEverything(nowMs: number): { readonly cancelled: readonly string[] };
  /**
   * Operational shutdown (SIGTERM or SIGINT with no stop present). Cancels active
   * tasks with the emergency-stop preservation, like stopEverything, but records
   * no stop: the coordinator is not stopped and gracefulStopAtMs is unchanged.
   */
  interruptAll(nowMs: number): { readonly cancelled: readonly string[] };
  approve(taskId: string, nowMs: number): { ok: true } | { ok: false; reason: string };
  restart(taskId: string): { ok: true; taskId: string } | { ok: false; reason: string };
  kill(): void;
  reconcile(
    taskId: string,
    callSequence: number,
    usage: ScriptedUsage,
  ): { ok: true } | { ok: false; reason: string };
  step(nowMs: number): void;
  run(startMs: number): number;
  pulse(nowMs: number): boolean;
  phone(nowMs: number): PhoneSurface;
  tasks(): readonly TaskView[];
  task(id: string): TaskView | null;
  slots(): readonly SlotView[];
  ledger(): readonly SpendLedgerRow[];
  transitions(): readonly LedgerTransition[];
  dispatches(): readonly DispatchNote[];
  notices(): readonly SpendNotice[];
  liveness(): readonly LivenessRecord[];
  answer(question: SpendQuestion, nowMs: number): SpendAnswer;
  countedNano(): number;
  /**
   * Reserve one Step 6 model call without assigning a slot. The row stays
   * outstanding at `reservationNano` until `settleStep6` or `releaseStep6`.
   */
  reserveStep6(input: Step6ReservationInput): { ok: true } | { ok: false; reason: string };
  settleStep6(
    taskId: string,
    usage: ScriptedUsage,
    report: string,
    finishAs?: {
      readonly status: 'completed' | 'failed' | 'cancelled';
      readonly reason: string | null;
    },
  ): { ok: true } | { ok: false; reason: string };
  releaseStep6(
    taskId: string,
    status: 'failed' | 'cancelled',
    reason: string,
    report: string | null,
  ): { ok: true } | { ok: false; reason: string };
  /**
   * The provider request may have been sent and no usage came back.
   * The reservation stays on the row and keeps counting.
   */
  uncertainStep6(
    taskId: string,
    status: 'completed' | 'failed' | 'cancelled',
    reason: string | null,
    report: string | null,
  ): { ok: true } | { ok: false; reason: string };
  /** Record a Step 6 outcome that never called the model and never reserved spend. */
  noteStep6(input: Step6NoteInput): { ok: true } | { ok: false; reason: string };
}

export interface ExecutionCoordinatorOptions {
  readonly slots?: 1 | 2 | 3;
  readonly root?: string;
  readonly subuidStart?: number;
  readonly subuidCount?: number;
  readonly workerId?: string;
  readonly limits?: SpendLimitConfig;
  /**
   * Durable totals from core_usage_record. A missing object refuses the reservation.
   * Omit this only for the fixture ledger, which still passes an explicit limits object.
   */
  readonly spendSource?: {
    read(taskId: string, nowMs: number): DurableSpendTotals | null;
  };
  readonly anomaly?: AnomalySettings;
  readonly consequential?: ConsequentialOutcomePort;
  readonly liveness?: (row: LivenessRecord) => void;
  /** A restored graceful stop. The next step must not be treated as host loss. */
  readonly gracefulStopAtMs?: number;
}

interface TaskState {
  id: string;
  capability: string;
  provider: string;
  model: string;
  turns: ScriptedTurn[];
  baseline: ProgressSignals;
  reservationNano: number;
  cursor: number;
  status: RuntimeTaskStatus;
  slotIndex: number | null;
  profileDir: string | null;
  runDir: string | null;
  uid: SubordinateUidBlock | null;
  stopReason: string | null;
  report: string | null;
  actions: number;
  activeMs: number;
  excludedApprovalMs: number;
  approvalStartedAtMs: number | null;
  restartedFrom: string | null;
  providerCalls: number;
  history: ProgressStep[];
  heldKeys: string[];
}

interface SlotState {
  index: number;
  taskId: string | null;
  uid: SubordinateUidBlock;
}

interface MutableLedgerRow {
  id: string;
  taskId: string;
  slot: number;
  provider: string;
  model: string;
  capability: string;
  callSequence: number;
  inputTokens: number;
  cachedInputTokens: number | null;
  outputTokens: number;
  durationMs: number;
  costNano: number;
  reservationNano: number;
  pricingVersion: string;
  measurement: 'actual' | 'estimated';
  providerReportedUsd: number | null;
  state: SpendLedgerRow['state'];
  recordedAtMs: number;
  refusal: 'provider_billing_limit' | null;
}

function viewTask(task: TaskState): TaskView {
  return {
    id: task.id,
    status: task.status,
    slotIndex: task.slotIndex,
    profileDir: task.profileDir,
    runDir: task.runDir,
    uid: task.uid,
    stopReason: task.stopReason,
    report: task.report,
    actions: task.actions,
    activeMs: task.activeMs,
    excludedApprovalMs: task.excludedApprovalMs,
    restartedFrom: task.restartedFrom,
    providerCalls: task.providerCalls,
    cursor: task.cursor,
  };
}

function copyRow(row: MutableLedgerRow): SpendLedgerRow {
  return { ...row };
}

/** A provider cost is recorded only when the response included a finite non-negative amount. */
function finiteReportedUsd(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

export function createExecutionCoordinator(
  options: ExecutionCoordinatorOptions = {},
): ExecutionCoordinator {
  const slotCount = options.slots ?? DEFAULT_EXECUTION_SLOTS;
  if (slotCount !== 1 && slotCount !== 2 && slotCount !== 3) {
    throw new Error('slot count must be 1, 2, or 3');
  }
  const root = options.root ?? '/var/lib/rocket/execution';
  const subuidStart = options.subuidStart ?? 100_000;
  const subuidCount = options.subuidCount ?? GUEST_SUBUID_COUNT;
  const workerId = options.workerId ?? 'rocket-execution';
  const limits = options.limits;
  const anomaly = options.anomaly ?? DEFAULT_ANOMALY;
  const port = options.consequential ?? createMemoryConsequentialPort();
  const slots: SlotState[] = [];
  for (let index = 0; index < slotCount; index += 1) {
    slots.push({
      index,
      taskId: null,
      uid: subordinateUidBlock(index, subuidStart, subuidCount),
    });
  }
  const tasks = new Map<string, TaskState>();
  const queue: string[] = [];
  const ledger: MutableLedgerRow[] = [];
  const transitions: LedgerTransition[] = [];
  const dispatches: DispatchNote[] = [];
  const holders = new Map<string, string>();
  const livenessRecords: LivenessRecord[] = [];
  let notices: readonly SpendNotice[] = [];
  let lastLivenessAtMs: number | null = null;
  let gracefulStopAtMs: number | null = options.gracefulStopAtMs ?? null;
  let stopped = options.gracefulStopAtMs !== undefined;
  if (options.gracefulStopAtMs !== undefined) {
    lastLivenessAtMs = options.gracefulStopAtMs;
    livenessRecords.push({
      workerId,
      recordedAtMs: options.gracefulStopAtMs,
      gracefulStopAtMs: options.gracefulStopAtMs,
      slotCount,
      busySlots: 0,
      waitingTasks: 0,
    });
  }
  let callSerial = 0;

  function busySlots(): number {
    return slots.filter((slot) => slot.taskId !== null).length;
  }

  function waitingTasks(): number {
    return queue.length;
  }

  function activeTaskId(): string | null {
    for (const slot of slots) {
      if (slot.taskId) return slot.taskId;
    }
    return null;
  }

  function pulse(nowMs: number): boolean {
    const due = lastLivenessAtMs === null || nowMs - lastLivenessAtMs >= LIVENESS_INTERVAL_MS;
    const previous =
      livenessRecords.length === 0 ? null : livenessRecords[livenessRecords.length - 1];
    const stopUnrecorded =
      gracefulStopAtMs !== null && (previous?.gracefulStopAtMs ?? null) === null;
    if (!due && !stopUnrecorded) return false;
    const row: LivenessRecord = {
      workerId,
      recordedAtMs: nowMs,
      gracefulStopAtMs,
      slotCount,
      busySlots: busySlots(),
      waitingTasks: waitingTasks(),
    };
    lastLivenessAtMs = nowMs;
    livenessRecords.push(row);
    options.liveness?.(row);
    return true;
  }

  function releaseOccupancy(task: TaskState): void {
    if (task.slotIndex === null) return;
    const slot = slots[task.slotIndex];
    if (slot && slot.taskId === task.id) slot.taskId = null;
  }

  function finish(task: TaskState, status: RuntimeTaskStatus, reason: string | null): void {
    if (
      task.heldKeys.length > 0 &&
      (status === 'cancelled' || status === 'interrupted' || status === 'failed')
    ) {
      preserveHeld(task, status === 'cancelled' ? 'cancel' : 'emergency_stop');
    }
    task.status = status;
    task.stopReason = reason;
    releaseOccupancy(task);
  }

  function interruptRunning(reason: string): void {
    for (const task of tasks.values()) {
      if (task.status !== 'running' && task.status !== 'awaiting_approval') continue;
      preserveHeld(task, 'emergency_stop');
      releaseTaskCommitment(task);
      finish(task, 'interrupted', reason);
    }
  }

  function countedNano(predicate: (row: MutableLedgerRow) => boolean): number {
    let total = 0;
    for (const row of ledger) {
      if (row.state === 'released') continue;
      if (row.state !== 'outstanding' && row.state !== 'settled' && row.state !== 'uncertain') {
        continue;
      }
      if (predicate(row)) total += row.costNano;
    }
    return total;
  }

  function pushRow(row: MutableLedgerRow): void {
    ledger.push(row);
    transitions.push({ id: row.id, state: row.state });
  }

  function setState(row: MutableLedgerRow, state: MutableLedgerRow['state']): void {
    row.state = state;
    transitions.push({ id: row.id, state });
  }

  function refreshNotices(nowMs: number): void {
    const byTask = new Map<
      string,
      { capability: string; costNano: number; recordedAtMs: number }
    >();
    for (const row of ledger) {
      if (row.state !== 'settled') continue;
      const current = byTask.get(row.taskId);
      if (!current) {
        byTask.set(row.taskId, {
          capability: row.capability,
          costNano: row.costNano,
          recordedAtMs: row.recordedAtMs,
        });
      } else {
        current.costNano += row.costNano;
        if (row.recordedAtMs > current.recordedAtMs) current.recordedAtMs = row.recordedAtMs;
      }
    }
    notices = unusualSpendNotices(
      [...byTask.entries()].map(([taskId, cost]) => ({ taskId, ...cost })),
      nowMs,
      anomaly,
    );
  }

  function reserve(
    task: TaskState,
    nowMs: number,
    durationMs: number,
  ): MutableLedgerRow | 'refused' {
    const monthWindow = utcMonthWindow(new Date(nowMs));
    const monthStart = monthWindow.start.getTime();
    const monthEnd = monthWindow.end.getTime();
    const month = countedNano(
      (row) => row.recordedAtMs >= monthStart && row.recordedAtMs < monthEnd,
    );
    const taskSpent = countedNano((row) => row.taskId === task.id);
    const durable = options.spendSource?.read(task.id, nowMs);
    const totals =
      options.spendSource !== undefined
        ? durable
        : {
            taskUsd: nanoToUsd(taskSpent),
            organizationMonthUsd: nanoToUsd(month),
            globalMonthUsd: nanoToUsd(month),
          };
    if (!totals) {
      finish(task, 'failed', 'malformed');
      return 'refused';
    }
    const decision = withinSpendLimits({
      taskUsd: totals.taskUsd,
      organizationMonthUsd: totals.organizationMonthUsd,
      globalMonthUsd: totals.globalMonthUsd,
      reservationUsd: nanoToUsd(task.reservationNano),
      limits,
    });
    if (!decision.ok) {
      finish(task, 'failed', decision.reason);
      return 'refused';
    }
    callSerial += 1;
    const row: MutableLedgerRow = {
      id: `${task.id}:${callSerial}`,
      taskId: task.id,
      slot: task.slotIndex ?? -1,
      provider: task.provider,
      model: task.model,
      capability: task.capability,
      callSequence: task.providerCalls + 1,
      inputTokens: 0,
      cachedInputTokens: null,
      outputTokens: 0,
      durationMs,
      costNano: task.reservationNano,
      reservationNano: task.reservationNano,
      pricingVersion: '',
      measurement: 'estimated',
      providerReportedUsd: null,
      state: 'outstanding',
      recordedAtMs: nowMs,
      refusal: null,
    };
    pushRow(row);
    task.providerCalls += 1;
    return row;
  }

  function settle(row: MutableLedgerRow, usage: ScriptedUsage): void {
    const priced = priceUsage(row.provider, row.model, {
      inputTokens: usage.inputTokens,
      cachedInputTokens: usage.cachedInputTokens ?? 0,
      outputTokens: usage.outputTokens,
    });
    row.inputTokens = usage.inputTokens;
    row.cachedInputTokens =
      typeof usage.cachedInputTokens === 'number' ? usage.cachedInputTokens : null;
    row.outputTokens = usage.outputTokens;
    const toolFeeNano =
      typeof usage.toolFeeNano === 'number' &&
      Number.isSafeInteger(usage.toolFeeNano) &&
      usage.toolFeeNano >= 0
        ? usage.toolFeeNano
        : 0;
    row.costNano = priced.nano + toolFeeNano;
    if (!Number.isSafeInteger(row.costNano)) throw new Error('usage');
    row.pricingVersion = priced.pricingVersion;
    row.measurement = usage.source === 'provider' ? 'actual' : 'estimated';
    row.providerReportedUsd = finiteReportedUsd(usage.providerReportedUsd);
    row.provider = priced.provider;
    row.model = priced.model;
    setState(row, 'settled');
  }

  function liveHolder(key: string): string | null {
    const owner = holders.get(key);
    if (!owner) return null;
    const held = tasks.get(owner);
    if (!held) return null;
    if (held.status !== 'running' && held.status !== 'awaiting_approval') return null;
    return owner;
  }

  function preserveHeld(task: TaskState, control: 'cancel' | 'emergency_stop'): void {
    for (const key of task.heldKeys) port.preserve(key, control);
  }

  /** Drop in-memory holds. The durable status stays whatever the port already recorded. */
  function releaseTaskCommitment(task: TaskState): void {
    for (const row of ledger) {
      if (row.taskId === task.id && row.state === 'outstanding') setState(row, 'uncertain');
    }
    for (const key of task.heldKeys) {
      if (holders.get(key) === task.id) holders.delete(key);
    }
    task.heldKeys = [];
  }

  function applyConsequential(task: TaskState, turn: ScriptedTurn): 'wait' | 'stop' | 'go' {
    const effect = turn.consequential;
    if (!effect) return 'go';
    const existing = port.lookup(effect.key);
    const owner = liveHolder(effect.key);
    if (existing === 'outcome_uncertain') {
      task.cursor += 1;
      finish(task, 'failed', 'uncertain_open');
      return 'stop';
    }
    if (existing === 'completed_verified' && owner !== task.id) {
      task.cursor += 1;
      finish(task, 'failed', 'already_completed');
      return 'stop';
    }
    if (existing === 'dispatched' && owner !== null && owner !== task.id) return 'wait';
    if (existing === 'dispatched' && owner === null) {
      task.cursor += 1;
      finish(task, 'failed', 'dispatched_unresolved');
      return 'stop';
    }
    if (existing !== 'dispatched') {
      const noted = port.recordDispatch(effect.key);
      if (!noted.ok) {
        task.cursor += 1;
        finish(task, 'failed', noted.reason);
        return 'stop';
      }
      if (!noted.preserved) {
        holders.set(effect.key, task.id);
        task.heldKeys.push(effect.key);
        dispatches.push({ taskId: task.id, key: effect.key });
      }
    }
    if (effect.outcome === 'completed_verified' || effect.outcome === 'outcome_uncertain') {
      port.noteTerminal(effect.key, effect.outcome);
      holders.delete(effect.key);
    }
    return 'go';
  }

  function advance(task: TaskState, nowMs: number): void {
    if (task.status !== 'running') return;
    if (task.actions >= ACTION_BACKSTOP) {
      finish(task, 'failed', 'action_backstop');
      return;
    }
    if (task.activeMs > ACTIVE_EXECUTION_BACKSTOP_MS) {
      finish(task, 'failed', 'active_duration');
      return;
    }
    if (task.cursor >= task.turns.length) {
      finish(task, 'completed', null);
      return;
    }
    const turn = task.turns[task.cursor];
    if (!turn) {
      finish(task, 'completed', null);
      return;
    }
    const gate = applyConsequential(task, turn);
    if (gate === 'wait') return;
    if (gate === 'stop') return;
    if (turn.approval) {
      task.cursor += 1;
      task.approvalStartedAtMs = nowMs;
      task.status = 'awaiting_approval';
      return;
    }
    if (turn.billingRefusal) {
      task.cursor += 1;
      task.providerCalls += 1;
      callSerial += 1;
      pushRow({
        id: `${task.id}:${callSerial}`,
        taskId: task.id,
        slot: task.slotIndex ?? -1,
        provider: task.provider,
        model: task.model,
        capability: task.capability,
        callSequence: task.providerCalls,
        inputTokens: 0,
        cachedInputTokens: null,
        outputTokens: 0,
        durationMs: turn.activeMs ?? 0,
        costNano: 0,
        reservationNano: 0,
        pricingVersion: '',
        measurement: 'estimated',
        providerReportedUsd: null,
        state: 'released',
        recordedAtMs: nowMs,
        refusal: 'provider_billing_limit',
      });
      task.report = PROVIDER_BILLING_LIMIT;
      finish(task, 'failed', 'provider_billing_limit');
      return;
    }
    const needsCall = Boolean(turn.usage || turn.unknownOutcome || turn.holdOutstanding);
    if (needsCall && !catalogPrice(task.provider, task.model)) {
      finish(task, 'failed', 'unpriced');
      return;
    }
    let reserved: MutableLedgerRow | null = null;
    if (needsCall) {
      const created = reserve(task, nowMs, turn.activeMs ?? 0);
      if (created === 'refused') return;
      reserved = created;
    }
    task.cursor += 1;
    task.history.push({ action: turn.action, signals: turn.signals });
    if (turn.action) task.actions += 1;
    task.activeMs += turn.activeMs ?? 0;
    if (reserved && turn.unknownOutcome) {
      setState(reserved, 'uncertain');
    } else if (reserved && turn.usage && !turn.holdOutstanding) {
      settle(reserved, turn.usage);
    }
    const decision = progressDecision(task.baseline, task.history);
    if (decision.stop) {
      finish(task, 'failed', decision.reason);
      return;
    }
    if (turn.holdOutstanding) return;
    if (task.actions >= ACTION_BACKSTOP) {
      finish(task, 'failed', 'action_backstop');
      return;
    }
    if (task.activeMs > ACTIVE_EXECUTION_BACKSTOP_MS) {
      finish(task, 'failed', 'active_duration');
      return;
    }
    if (task.cursor >= task.turns.length) finish(task, 'completed', null);
  }

  function blockBeforeSlot(
    task: TaskState,
  ): 'wait' | 'uncertain_open' | 'already_completed' | 'dispatched_unresolved' | null {
    const key = task.turns[task.cursor]?.consequential?.key;
    if (!key) return null;
    const existing = port.lookup(key);
    if (existing === 'outcome_uncertain') return 'uncertain_open';
    if (existing === 'completed_verified') return 'already_completed';
    if (existing === 'dispatched') {
      const owner = liveHolder(key);
      if (owner !== null && owner !== task.id) return 'wait';
      return 'dispatched_unresolved';
    }
    return null;
  }

  function assign(): void {
    if (stopped) return;
    for (const slot of slots) {
      if (slot.taskId) continue;
      while (!slot.taskId) {
        const index = queue.findIndex((id) => {
          const candidate = tasks.get(id);
          return Boolean(
            candidate && candidate.status === 'queued' && blockBeforeSlot(candidate) !== 'wait',
          );
        });
        if (index < 0) break;
        const nextId = queue.splice(index, 1)[0];
        if (!nextId) break;
        const task = tasks.get(nextId);
        if (!task || task.status !== 'queued') continue;
        const block = blockBeforeSlot(task);
        if (block && block !== 'wait') {
          finish(task, 'failed', block);
          continue;
        }
        const paths = slotWorkspacePaths(root, slot.index, task.id);
        slot.taskId = task.id;
        task.slotIndex = slot.index;
        task.profileDir = paths.profileDir;
        task.runDir = paths.runDir;
        task.uid = slot.uid;
        task.status = 'running';
      }
    }
  }

  function hostGap(nowMs: number): boolean {
    return (
      lastLivenessAtMs !== null &&
      gracefulStopAtMs === null &&
      nowMs - lastLivenessAtMs > LIVENESS_STALE_MS
    );
  }

  function createTask(input: ExecutionTaskInput, restartedFrom: string | null): TaskState {
    if (!TASK_ID.test(input.id)) throw new Error('task id');
    if (tasks.has(input.id)) throw new Error('task id');
    const task: TaskState = {
      id: input.id,
      capability: input.capability,
      provider: input.provider ?? 'openai',
      model: input.model ?? 'gpt-6.2-sol',
      turns: [...input.turns],
      baseline: input.baseline ?? blankSignals(),
      reservationNano: input.reservationNano ?? DEFAULT_RESERVATION_NANO,
      cursor: 0,
      status: 'queued',
      slotIndex: null,
      profileDir: null,
      runDir: null,
      uid: null,
      stopReason: null,
      report: null,
      actions: 0,
      activeMs: 0,
      excludedApprovalMs: 0,
      approvalStartedAtMs: null,
      restartedFrom,
      providerCalls: 0,
      history: [],
      heldKeys: [],
    };
    tasks.set(task.id, task);
    queue.push(task.id);
    return task;
  }

  /** A Step 6 model call is not a browser slot. Leaving it off the queue keeps the launcher idle. */
  function createUnslotted(input: {
    taskId: string;
    capability: string;
    provider: string;
    model: string;
    reservationNano: number;
  }): TaskState | 'task' {
    if (!TASK_ID.test(input.taskId) || tasks.has(input.taskId)) return 'task';
    const task: TaskState = {
      id: input.taskId,
      capability: input.capability,
      provider: input.provider,
      model: input.model,
      turns: [],
      baseline: blankSignals(),
      reservationNano: input.reservationNano,
      cursor: 0,
      status: 'running',
      slotIndex: null,
      profileDir: null,
      runDir: null,
      uid: null,
      stopReason: null,
      report: null,
      actions: 0,
      activeMs: 0,
      excludedApprovalMs: 0,
      approvalStartedAtMs: null,
      restartedFrom: null,
      providerCalls: 0,
      history: [],
      heldKeys: [],
    };
    tasks.set(task.id, task);
    return task;
  }

  function signature(): string {
    const parts: string[] = [];
    for (const task of tasks.values()) {
      parts.push(
        `${task.id}:${task.status}:${task.cursor}:${task.actions}:${task.slotIndex ?? '-'}`,
      );
    }
    parts.push(`q:${queue.join(',')}`);
    parts.push(`s:${slots.map((slot) => slot.taskId ?? '-').join(',')}`);
    return parts.join('|');
  }

  return {
    workerId,
    slotCount,
    permanentSubAgents(): readonly never[] {
      return [];
    },
    submit(
      input: ExecutionTaskInput,
    ): { ok: true; status: RuntimeTaskStatus } | { ok: false; reason: string } {
      if (stopped) return { ok: false, reason: 'stopped' };
      if (!TASK_ID.test(input.id) || tasks.has(input.id)) return { ok: false, reason: 'task' };
      const task = createTask(input, null);
      return { ok: true, status: task.status };
    },
    cancel(
      taskId: string,
    ): { ok: true; status: RuntimeTaskStatus } | { ok: false; reason: string } {
      const task = tasks.get(taskId);
      if (!task) return { ok: false, reason: 'missing' };
      if (task.status === 'queued') {
        const index = queue.indexOf(taskId);
        if (index >= 0) queue.splice(index, 1);
        preserveHeld(task, 'cancel');
        releaseTaskCommitment(task);
        finish(task, 'cancelled', 'cancelled');
        return { ok: true, status: task.status };
      }
      if (task.status === 'running' || task.status === 'awaiting_approval') {
        preserveHeld(task, 'cancel');
        releaseTaskCommitment(task);
        finish(task, 'cancelled', 'cancelled');
        return { ok: true, status: task.status };
      }
      return { ok: true, status: task.status };
    },
    stopEverything(nowMs: number): { readonly cancelled: readonly string[] } {
      const cancelled: string[] = [];
      for (const task of tasks.values()) {
        if (
          task.status === 'queued' ||
          task.status === 'running' ||
          task.status === 'awaiting_approval'
        ) {
          if (task.status === 'queued') {
            const index = queue.indexOf(task.id);
            if (index >= 0) queue.splice(index, 1);
          }
          preserveHeld(task, 'emergency_stop');
          releaseTaskCommitment(task);
          finish(task, 'cancelled', 'stop_everything');
          cancelled.push(task.id);
        }
      }
      stopped = true;
      gracefulStopAtMs = nowMs;
      pulse(nowMs);
      return { cancelled };
    },
    interruptAll(_nowMs: number): { readonly cancelled: readonly string[] } {
      const cancelled: string[] = [];
      for (const task of tasks.values()) {
        if (
          task.status === 'queued' ||
          task.status === 'running' ||
          task.status === 'awaiting_approval'
        ) {
          if (task.status === 'queued') {
            const index = queue.indexOf(task.id);
            if (index >= 0) queue.splice(index, 1);
          }
          preserveHeld(task, 'emergency_stop');
          releaseTaskCommitment(task);
          finish(task, 'cancelled', 'shutdown');
          cancelled.push(task.id);
        }
      }
      return { cancelled };
    },
    approve(taskId: string, nowMs: number): { ok: true } | { ok: false; reason: string } {
      const task = tasks.get(taskId);
      if (!task || task.status !== 'awaiting_approval' || task.approvalStartedAtMs === null) {
        return { ok: false, reason: 'not_waiting' };
      }
      task.excludedApprovalMs += Math.max(0, nowMs - task.approvalStartedAtMs);
      task.approvalStartedAtMs = null;
      task.status = 'running';
      return { ok: true };
    },
    restart(taskId: string): { ok: true; taskId: string } | { ok: false; reason: string } {
      const task = tasks.get(taskId);
      if (!task) return { ok: false, reason: 'missing' };
      if (task.status !== 'interrupted') return { ok: false, reason: 'not_interrupted' };
      if (stopped) return { ok: false, reason: 'stopped' };
      const id = `${task.id}~restart`;
      if (tasks.has(id) || !TASK_ID.test(id)) return { ok: false, reason: 'task' };
      createTask(
        {
          id,
          capability: task.capability,
          provider: task.provider,
          model: task.model,
          turns: task.turns,
          baseline: task.baseline,
          reservationNano: task.reservationNano,
        },
        task.id,
      );
      return { ok: true, taskId: id };
    },
    kill(): void {
      for (const row of ledger) {
        if (row.state !== 'outstanding') continue;
        const task = tasks.get(row.taskId);
        if (!task) continue;
        if (task.status !== 'running' && task.status !== 'awaiting_approval') continue;
        setState(row, 'uncertain');
      }
      for (const task of tasks.values()) {
        if (task.status !== 'running' && task.status !== 'awaiting_approval') continue;
        for (const key of task.heldKeys) {
          port.preserve(key, 'emergency_stop');
          port.recordUnconfirmed(key);
          holders.delete(key);
        }
        finish(task, 'interrupted', 'killed');
      }
    },
    reconcile(
      taskId: string,
      callSequence: number,
      usage: ScriptedUsage,
    ): { ok: true } | { ok: false; reason: string } {
      const row = ledger.find(
        (item) => item.taskId === taskId && item.callSequence === callSequence,
      );
      if (!row) return { ok: false, reason: 'missing' };
      if (row.state !== 'uncertain') return { ok: false, reason: 'not_uncertain' };
      settle(row, usage);
      return { ok: true };
    },
    step(nowMs: number): void {
      if (gracefulStopAtMs !== null) {
        if (lastLivenessAtMs === null || nowMs - lastLivenessAtMs >= LIVENESS_INTERVAL_MS) {
          pulse(nowMs);
        }
        return;
      }
      if (hostGap(nowMs)) {
        interruptRunning('host_lost');
        pulse(nowMs);
        return;
      }
      if (lastLivenessAtMs === null || nowMs - lastLivenessAtMs >= LIVENESS_INTERVAL_MS) {
        pulse(nowMs);
      }
      assign();
      for (const slot of slots) {
        if (!slot.taskId) continue;
        const task = tasks.get(slot.taskId);
        if (!task) continue;
        advance(task, nowMs);
      }
      refreshNotices(nowMs);
    },
    run(startMs: number): number {
      let now = startMs;
      for (let guard = 0; guard < 10_000; guard += 1) {
        const mark = signature();
        this.step(now);
        if (signature() === mark) break;
        now += 1;
      }
      return now;
    },
    pulse,
    phone(nowMs: number): PhoneSurface {
      return phoneHostState({
        nowMs,
        lastLivenessAtMs,
        gracefulStopAtMs,
        busySlots: busySlots(),
        slotCount,
        waitingTasks: waitingTasks(),
        activeTaskId: activeTaskId(),
      });
    },
    tasks(): readonly TaskView[] {
      return [...tasks.values()].map(viewTask);
    },
    task(id: string): TaskView | null {
      const task = tasks.get(id);
      return task ? viewTask(task) : null;
    },
    slots(): readonly SlotView[] {
      return slots.map((slot) => {
        const task = slot.taskId ? tasks.get(slot.taskId) : null;
        return {
          index: slot.index,
          taskId: slot.taskId,
          uid: slot.uid,
          profileDir: task?.profileDir ?? null,
          runDir: task?.runDir ?? null,
        };
      });
    },
    ledger(): readonly SpendLedgerRow[] {
      return ledger.map(copyRow);
    },
    transitions(): readonly LedgerTransition[] {
      return [...transitions];
    },
    dispatches(): readonly DispatchNote[] {
      return [...dispatches];
    },
    notices(): readonly SpendNotice[] {
      return notices;
    },
    liveness(): readonly LivenessRecord[] {
      return [...livenessRecords];
    },
    answer(question: SpendQuestion, nowMs: number): SpendAnswer {
      return conversationalSpend(ledger.map(copyRow), question, nowMs);
    },
    countedNano(): number {
      return countedNano(() => true);
    },
    reserveStep6(input) {
      if (stopped) return { ok: false as const, reason: 'stopped' };
      if (!Number.isSafeInteger(input.reservationNano) || input.reservationNano < 1) {
        return { ok: false as const, reason: 'malformed' };
      }
      const priced = catalogPrice(input.provider, input.model);
      if (!priced) return { ok: false as const, reason: 'unpriced' };
      const decision = withinSpendLimits({
        taskUsd: input.totals.taskUsd,
        organizationMonthUsd: input.totals.organizationMonthUsd,
        globalMonthUsd: input.totals.globalMonthUsd,
        reservationUsd: nanoToUsd(input.reservationNano),
        limits: input.limits,
      });
      if (!decision.ok) return { ok: false as const, reason: decision.reason };
      const task = createUnslotted(input);
      if (task === 'task') return { ok: false as const, reason: 'task' };
      callSerial += 1;
      task.providerCalls = 1;
      pushRow({
        id: `${task.id}:${callSerial}`,
        taskId: task.id,
        slot: -1,
        provider: priced.provider,
        model: priced.model,
        capability: task.capability,
        callSequence: task.providerCalls,
        inputTokens: 0,
        cachedInputTokens: null,
        outputTokens: 0,
        durationMs: 0,
        costNano: input.reservationNano,
        reservationNano: input.reservationNano,
        pricingVersion: priced.pricingVersion,
        measurement: 'estimated',
        providerReportedUsd: null,
        state: 'outstanding',
        recordedAtMs: input.nowMs,
        refusal: null,
      });
      return { ok: true as const };
    },
    settleStep6(taskId, usage, report, finishAs) {
      const task = tasks.get(taskId);
      const row = ledger.find((item) => item.taskId === taskId && item.state === 'outstanding');
      if (!task || !row) return { ok: false as const, reason: 'missing' };
      settle(row, usage);
      task.report = report;
      finish(task, finishAs?.status ?? 'completed', finishAs?.reason ?? null);
      return { ok: true as const };
    },
    releaseStep6(taskId, status, reason, report) {
      const task = tasks.get(taskId);
      if (!task) return { ok: false as const, reason: 'missing' };
      const row = ledger.find((item) => item.taskId === taskId && item.state === 'outstanding');
      if (row) setState(row, 'released');
      task.report = report;
      finish(task, status, reason);
      return { ok: true as const };
    },
    uncertainStep6(taskId, status, reason, report) {
      const task = tasks.get(taskId);
      if (!task) return { ok: false as const, reason: 'missing' };
      const row = ledger.find((item) => item.taskId === taskId && item.state === 'outstanding');
      if (row) setState(row, 'uncertain');
      task.report = report;
      finish(task, status, reason);
      return { ok: true as const };
    },
    noteStep6(input) {
      if (stopped) return { ok: false as const, reason: 'stopped' };
      const task = createUnslotted({
        taskId: input.taskId,
        capability: input.capability,
        provider: input.provider,
        model: input.model,
        reservationNano: 1,
      });
      if (task === 'task') return { ok: false as const, reason: 'task' };
      task.report = input.report;
      finish(task, input.status, input.reason);
      return { ok: true as const };
    },
  };
}

export const ACTIVE_BACKSTOP_MS = ACTIVE_EXECUTION_BACKSTOP_MS;
export const ACTION_LIMIT = ACTION_BACKSTOP;
export const DEFAULT_RESERVATION = DEFAULT_RESERVATION_NANO;
export const ONE_USD_NANO = NANO_PER_USD;
