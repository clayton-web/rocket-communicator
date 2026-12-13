import { LIVENESS_STALE_MS, type ProgressSignals, type ScriptedTurn } from '@aicaa/rocket-core';

export const CONTROL_CAPABILITY = 'control';

export const CLAIM_TASKS_SQL = `
SELECT "id"
FROM "execution_task_queue"
WHERE "organization_id" = $1
  AND "capability_id" <> 'control'
  AND (
    "status" = 'queued'
    OR ("status" = 'leased' AND "lease_expires_at" <= $2::timestamptz)
  )
ORDER BY "created_at", "id"
LIMIT $3::int
FOR UPDATE SKIP LOCKED
`;

export const CLAIM_CONTROLS_SQL = `
SELECT "id"
FROM "execution_task_queue"
WHERE "organization_id" = $1
  AND "capability_id" = 'control'
  AND (
    "status" = 'queued'
    OR ("status" = 'leased' AND "lease_expires_at" <= $2::timestamptz)
  )
ORDER BY "created_at", "id"
LIMIT $3::int
FOR UPDATE SKIP LOCKED
`;

const TASK_ID = /^[A-Za-z0-9_.:~-]{1,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export type QueueStatus =
  'queued' | 'leased' | 'running' | 'finished' | 'interrupted' | 'refused' | 'cancelled';

export type ControlKind = 'cancel' | 'redirect' | 'stop_everything' | 'kill' | 'approve';

/** Result of cancelling a task the coordinator has not claimed. */
export type UnclaimedCancel = 'cancelled' | 'not_found' | 'already_running';

export interface QueuedTask {
  readonly id: string;
  readonly organizationId: string;
  readonly taskId: string;
  readonly capabilityId: string;
  readonly provider: string | null;
  readonly modelId: string | null;
  readonly turns: readonly ScriptedTurn[];
  readonly baseline: ProgressSignals | null;
  /** Ignored by the host. The key is derived from the operation fields. */
  readonly operationKey: string | null;
  readonly payloadDigest: string | null;
  readonly scenario: string | null;
  readonly actionKind: string | null;
  readonly method: string | null;
  readonly targetUrl: string | null;
  readonly recipient: string | null;
  readonly threadRef: string | null;
  readonly status: QueueStatus;
}

export interface QueueControl {
  readonly id: string;
  readonly kind: ControlKind;
  readonly taskId: string | null;
  readonly redirectStatus: number | null;
  readonly redirectMethod: string | null;
  readonly redirectUrl: string | null;
  readonly redirectDigest: string | null;
  readonly approvalId: string | null;
}

export interface EnqueueTask {
  readonly id: string;
  readonly organizationId: string;
  readonly taskId: string;
  readonly capabilityId: string;
  readonly provider?: string | null;
  readonly modelId?: string | null;
  readonly turns: readonly ScriptedTurn[];
  readonly baseline?: ProgressSignals | null;
  readonly operationKey?: string | null;
  readonly payloadDigest?: string | null;
  readonly scenario?: string | null;
  readonly actionKind?: string | null;
  readonly method?: string | null;
  readonly targetUrl?: string | null;
  readonly recipient?: string | null;
  readonly threadRef?: string | null;
  readonly nowMs: number;
}

export interface EnqueueControl {
  readonly id: string;
  readonly organizationId: string;
  readonly kind: ControlKind;
  readonly taskId?: string | null;
  readonly redirectStatus?: number | null;
  readonly redirectMethod?: string | null;
  readonly redirectUrl?: string | null;
  readonly redirectDigest?: string | null;
  readonly approvalId?: string | null;
  readonly nowMs: number;
}

export interface ClaimInput {
  readonly organizationId: string;
  readonly workerId: string;
  readonly limit: number;
  readonly nowMs: number;
  readonly leaseMs: number;
}

export interface HeartbeatInput {
  readonly workerId: string;
  readonly nowMs: number;
  readonly leaseMs: number;
  readonly gracefulStopAtMs: number | null;
  readonly slotCount: number;
  readonly busySlots: number;
  readonly waitingTasks: number;
}

export interface TaskQueue {
  enqueue(input: EnqueueTask): Promise<void>;
  enqueueControl(input: EnqueueControl): Promise<void>;
  claim(input: ClaimInput): Promise<readonly QueuedTask[]>;
  claimControls(input: ClaimInput): Promise<readonly QueueControl[]>;
  /**
   * Cancel one queued or leased task row. A running row is left alone.
   * The update is the only thing that reports `cancelled`.
   */
  cancelQueued(organizationId: string, taskId: string): Promise<UnclaimedCancel>;
  /** A queued cancel control for this task. Does not claim it. */
  pendingCancel(organizationId: string, taskId: string): Promise<boolean>;
  markRunning(id: string, workerId: string, nowMs: number, leaseMs: number): Promise<void>;
  finish(
    id: string,
    workerId: string,
    status: 'finished' | 'interrupted' | 'refused' | 'cancelled',
  ): Promise<void>;
  heartbeat(input: HeartbeatInput): Promise<void>;
  sweepLost(nowMs: number): Promise<readonly string[]>;
  /** Startup: this worker's leftover running rows are not claimed again. */
  interruptOwnRunning(workerId: string): Promise<readonly string[]>;
  getByTaskId(organizationId: string, taskId: string): Promise<QueuedTask | null>;
}

interface MemoryRow {
  id: string;
  organizationId: string;
  taskId: string;
  capabilityId: string;
  provider: string | null;
  modelId: string | null;
  turns: ScriptedTurn[];
  baseline: ProgressSignals | null;
  operationKey: string | null;
  payloadDigest: string | null;
  scenario: string | null;
  actionKind: string | null;
  method: string | null;
  targetUrl: string | null;
  recipient: string | null;
  threadRef: string | null;
  approvalId: string | null;
  status: QueueStatus;
  leaseOwner: string | null;
  leaseExpiresAtMs: number | null;
  control: ControlKind | null;
  redirectStatus: number | null;
  redirectMethod: string | null;
  redirectUrl: string | null;
  redirectDigest: string | null;
  createdAtMs: number;
}

interface MemoryLiveness {
  recordedAtMs: number;
  gracefulStopAtMs: number | null;
}

export function assertTaskIdentity(input: {
  id: string;
  organizationId: string;
  taskId: string;
  operationKey?: string | null;
  payloadDigest?: string | null;
}): void {
  if (
    !TASK_ID.test(input.id) ||
    !TASK_ID.test(input.organizationId) ||
    !TASK_ID.test(input.taskId)
  ) {
    throw new Error('task id');
  }
  if (input.operationKey != null && !HEX64.test(input.operationKey))
    throw new Error('operation key');
  if (input.payloadDigest != null && !HEX64.test(input.payloadDigest))
    throw new Error('payload digest');
}

function viewTask(row: MemoryRow): QueuedTask {
  return {
    id: row.id,
    organizationId: row.organizationId,
    taskId: row.taskId,
    capabilityId: row.capabilityId,
    provider: row.provider,
    modelId: row.modelId,
    turns: row.turns,
    baseline: row.baseline,
    operationKey: row.operationKey,
    payloadDigest: row.payloadDigest,
    scenario: row.scenario,
    actionKind: row.actionKind,
    method: row.method,
    targetUrl: row.targetUrl,
    recipient: row.recipient,
    threadRef: row.threadRef,
    status: row.status,
  };
}

function viewControl(row: MemoryRow): QueueControl {
  if (!row.control) throw new Error('control');
  return {
    id: row.id,
    kind: row.control,
    taskId: row.taskId,
    redirectStatus: row.redirectStatus,
    redirectMethod: row.redirectMethod,
    redirectUrl: row.redirectUrl,
    redirectDigest: row.redirectDigest,
    approvalId: row.approvalId,
  };
}

/**
 * In-memory queue with the same claim rule as FOR UPDATE SKIP LOCKED.
 * A claim that has not committed is invisible to the next claimer.
 * Expired leases of rows that never started are claimable again.
 * Running rows are not claimable; a stale host heartbeat interrupts them.
 */
export function createMemoryQueue(): TaskQueue {
  const rows: MemoryRow[] = [];
  const liveness = new Map<string, MemoryLiveness>();
  let chain: Promise<unknown> = Promise.resolve();

  function exclusive<T>(fn: () => T): Promise<T> {
    const run = chain.then(() => fn());
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function claimable(row: MemoryRow, nowMs: number, controls: boolean): boolean {
    const isControl = row.capabilityId === CONTROL_CAPABILITY;
    if (isControl !== controls) return false;
    if (row.status === 'queued') return true;
    if (row.status !== 'leased' || row.leaseExpiresAtMs === null) return false;
    return row.leaseExpiresAtMs <= nowMs;
  }

  return {
    enqueue(input) {
      return exclusive(() => {
        assertTaskIdentity(input);
        if (input.capabilityId === CONTROL_CAPABILITY) throw new Error('control capability');
        if (rows.some((row) => row.id === input.id)) throw new Error('queue id');
        if (
          rows.some(
            (row) =>
              row.capabilityId !== CONTROL_CAPABILITY &&
              row.organizationId === input.organizationId &&
              row.taskId === input.taskId,
          )
        ) {
          throw new Error('task id');
        }
        rows.push({
          id: input.id,
          organizationId: input.organizationId,
          taskId: input.taskId,
          capabilityId: input.capabilityId,
          provider: input.provider ?? null,
          modelId: input.modelId ?? null,
          turns: [...input.turns],
          baseline: input.baseline ?? null,
          operationKey: input.operationKey ?? null,
          payloadDigest: input.payloadDigest ?? null,
          scenario: input.scenario ?? null,
          actionKind: input.actionKind ?? null,
          method: input.method ?? null,
          targetUrl: input.targetUrl ?? null,
          recipient: input.recipient ?? null,
          threadRef: input.threadRef ?? null,
          approvalId: null,
          status: 'queued',
          leaseOwner: null,
          leaseExpiresAtMs: null,
          control: null,
          redirectStatus: null,
          redirectMethod: null,
          redirectUrl: null,
          redirectDigest: null,
          createdAtMs: input.nowMs,
        });
      });
    },
    enqueueControl(input) {
      return exclusive(() => {
        if (!TASK_ID.test(input.id) || !TASK_ID.test(input.organizationId))
          throw new Error('task id');
        if (rows.some((row) => row.id === input.id)) throw new Error('queue id');
        const taskId = input.taskId ?? input.id;
        if (!TASK_ID.test(taskId)) throw new Error('task id');
        rows.push({
          id: input.id,
          organizationId: input.organizationId,
          taskId,
          capabilityId: CONTROL_CAPABILITY,
          provider: null,
          modelId: null,
          turns: [],
          baseline: null,
          operationKey: null,
          payloadDigest: null,
          scenario: null,
          actionKind: null,
          method: null,
          targetUrl: null,
          recipient: null,
          threadRef: null,
          approvalId: input.approvalId ?? null,
          status: 'queued',
          leaseOwner: null,
          leaseExpiresAtMs: null,
          control: input.kind,
          redirectStatus: input.redirectStatus ?? null,
          redirectMethod: input.redirectMethod ?? null,
          redirectUrl: input.redirectUrl ?? null,
          redirectDigest: input.redirectDigest ?? null,
          createdAtMs: input.nowMs,
        });
      });
    },
    claim(input) {
      return exclusive(() => take(rows, input, false).map(viewTask));
    },
    claimControls(input) {
      return exclusive(() => take(rows, input, true).map(viewControl));
    },
    cancelQueued(organizationId, taskId) {
      return exclusive(() => cancelUnclaimed(rows, organizationId, taskId));
    },
    pendingCancel(organizationId, taskId) {
      return exclusive(() =>
        rows.some(
          (row) =>
            row.organizationId === organizationId &&
            row.taskId === taskId &&
            row.control === 'cancel' &&
            row.status === 'queued',
        ),
      );
    },
    markRunning(id, workerId, nowMs, leaseMs) {
      return exclusive(() => {
        const row = rows.find((item) => item.id === id && item.leaseOwner === workerId);
        if (!row || (row.status !== 'leased' && row.status !== 'running')) return;
        row.status = 'running';
        row.leaseExpiresAtMs = nowMs + leaseMs;
      });
    },
    finish(id, workerId, status) {
      return exclusive(() => {
        const row = rows.find((item) => item.id === id && item.leaseOwner === workerId);
        if (!row) return;
        if (row.status === 'interrupted') return;
        row.status = status;
        row.leaseOwner = null;
        row.leaseExpiresAtMs = null;
      });
    },
    heartbeat(input) {
      return exclusive(() => {
        liveness.set(input.workerId, {
          recordedAtMs: input.nowMs,
          gracefulStopAtMs:
            liveness.get(input.workerId)?.gracefulStopAtMs ?? input.gracefulStopAtMs,
        });
        for (const row of rows) {
          if (row.leaseOwner !== input.workerId) continue;
          if (row.status !== 'leased' && row.status !== 'running') continue;
          row.leaseExpiresAtMs = input.nowMs + input.leaseMs;
        }
      });
    },
    interruptOwnRunning(workerId) {
      return exclusive(() => {
        const interrupted: string[] = [];
        for (const row of rows) {
          if (row.leaseOwner !== workerId || row.status !== 'running') continue;
          if (row.capabilityId === CONTROL_CAPABILITY) continue;
          row.status = 'interrupted';
          row.leaseOwner = null;
          row.leaseExpiresAtMs = null;
          interrupted.push(row.taskId);
        }
        return interrupted;
      });
    },
    sweepLost(nowMs) {
      return exclusive(() => {
        const interrupted: string[] = [];
        for (const row of rows) {
          if (row.status !== 'running' || !row.leaseOwner) continue;
          const live = liveness.get(row.leaseOwner);
          if (!live || live.gracefulStopAtMs !== null) continue;
          if (nowMs - live.recordedAtMs <= LIVENESS_STALE_MS) continue;
          row.status = 'interrupted';
          row.leaseOwner = null;
          row.leaseExpiresAtMs = null;
          interrupted.push(row.taskId);
        }
        return interrupted;
      });
    },
    getByTaskId(organizationId, taskId) {
      return exclusive(() => {
        const row = rows.find(
          (item) =>
            item.organizationId === organizationId &&
            item.taskId === taskId &&
            item.capabilityId !== CONTROL_CAPABILITY,
        );
        return row ? viewTask(row) : null;
      });
    },
  };

  function cancelUnclaimed(
    all: MemoryRow[],
    organizationId: string,
    taskId: string,
  ): UnclaimedCancel {
    const row = all.find(
      (item) =>
        item.organizationId === organizationId &&
        item.taskId === taskId &&
        item.capabilityId !== CONTROL_CAPABILITY,
    );
    if (!row || (row.status !== 'queued' && row.status !== 'leased' && row.status !== 'running')) {
      return 'not_found';
    }
    if (row.status === 'running') return 'already_running';
    row.status = 'cancelled';
    row.leaseOwner = null;
    row.leaseExpiresAtMs = null;
    return 'cancelled';
  }

  function take(all: MemoryRow[], input: ClaimInput, controls: boolean): MemoryRow[] {
    if (input.limit <= 0) return [];
    const picked = all
      .filter(
        (row) =>
          row.organizationId === input.organizationId && claimable(row, input.nowMs, controls),
      )
      .sort(
        (left, right) => left.createdAtMs - right.createdAtMs || left.id.localeCompare(right.id),
      )
      .slice(0, input.limit);
    for (const row of picked) {
      row.status = 'leased';
      row.leaseOwner = input.workerId;
      row.leaseExpiresAtMs = input.nowMs + input.leaseMs;
    }
    return picked;
  }
}
