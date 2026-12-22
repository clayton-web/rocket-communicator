import type { DbClient } from '@aicaa/db';
import { LIVENESS_STALE_MS } from '@aicaa/rocket-core';

/** Engine written for Core asks and step6 runs that the guest worker claims. */
export const EXECUTION_HOST_ENGINE = 'execution-host';

export type ExecutionAvailabilityState = 'waiting' | 'stopped';

export interface ExecutionAvailability {
  state: ExecutionAvailabilityState;
  title: string;
  detail: string;
}

export const WAITING_FOR_EXECUTION_COMPUTER: ExecutionAvailability = {
  state: 'waiting',
  title: 'Waiting for execution computer',
  detail: 'This request is waiting for the execution computer to reconnect. You can cancel it.',
};

export const EXECUTION_COMPUTER_STOPPED: ExecutionAvailability = {
  state: 'stopped',
  title: 'Execution computer is stopped',
  detail:
    'The execution computer was stopped. This request will not resume on its own. You can cancel it.',
};

export interface LivenessSnapshot {
  workerId: string;
  recordedAtMs: number;
  gracefulStopAtMs: number | null;
  organizationId: string | null;
}

export interface AvailabilityInput {
  nowMs: number;
  organizationId: string;
  requestStatus: string;
  engine: string | null;
  orgStopped: boolean;
  leaseOwner: string | null;
  hosts: readonly LivenessSnapshot[];
}

function isFresh(host: LivenessSnapshot, nowMs: number): boolean {
  return nowMs - host.recordedAtMs <= LIVENESS_STALE_MS;
}

function scopedHosts(
  hosts: readonly LivenessSnapshot[],
  organizationId: string,
): LivenessSnapshot[] {
  return hosts.filter((host) => host.organizationId === organizationId);
}

/**
 * Classify whether an execution-host request should show a waiting or stopped message.
 * Relay turns and settled requests return null. A live, unstopped host also returns null
 * so the existing "Working on it…" copy stays. This never changes request or queue rows.
 */
export function classifyExecutionAvailability(
  input: AvailabilityInput,
): ExecutionAvailability | null {
  if (input.engine !== EXECUTION_HOST_ENGINE) return null;
  if (input.requestStatus !== 'pending' && input.requestStatus !== 'running') return null;

  const hosts = scopedHosts(input.hosts, input.organizationId);
  const applicable = input.leaseOwner
    ? hosts.filter((host) => host.workerId === input.leaseOwner)
    : hosts;

  const intentionalStop =
    input.orgStopped || applicable.some((host) => host.gracefulStopAtMs !== null);
  if (intentionalStop) return EXECUTION_COMPUTER_STOPPED;

  const live = applicable.some(
    (host) => host.gracefulStopAtMs === null && isFresh(host, input.nowMs),
  );
  if (live) return null;
  return WAITING_FOR_EXECUTION_COMPUTER;
}

/**
 * Read heartbeat, lease, and stop rows for one request. SELECT only: no fail, cancel,
 * requeue, or stop-record writes.
 */
export async function readExecutionAvailability(
  db: DbClient,
  input: {
    organizationId: string;
    requestId: string;
    requestStatus: string;
    engine: string | null;
    nowMs?: number;
  },
): Promise<ExecutionAvailability | null> {
  if (input.engine !== EXECUTION_HOST_ENGINE) return null;
  if (input.requestStatus !== 'pending' && input.requestStatus !== 'running') return null;

  const [orgStop, queueRows, hostRows] = await Promise.all([
    db.executionOrgStop.findUnique({
      where: { organizationId: input.organizationId },
      select: { organizationId: true },
    }),
    db.executionTaskQueue.findMany({
      where: {
        organizationId: input.organizationId,
        taskId: input.requestId,
        capabilityId: { not: 'control' },
      },
      select: { leaseOwner: true },
      take: 1,
    }),
    db.executionHostLiveness.findMany({
      where: { organizationId: input.organizationId },
      select: {
        workerId: true,
        recordedAt: true,
        gracefulStopAt: true,
        organizationId: true,
      },
    }),
  ]);

  return classifyExecutionAvailability({
    nowMs: input.nowMs ?? Date.now(),
    organizationId: input.organizationId,
    requestStatus: input.requestStatus,
    engine: input.engine,
    orgStopped: orgStop !== null,
    leaseOwner: queueRows[0]?.leaseOwner ?? null,
    hosts: hostRows.map((row) => ({
      workerId: row.workerId,
      recordedAtMs: row.recordedAt.getTime(),
      gracefulStopAtMs: row.gracefulStopAt ? row.gracefulStopAt.getTime() : null,
      organizationId: row.organizationId,
    })),
  });
}
