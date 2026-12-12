import { createHash } from 'node:crypto';

import type { DbClient } from '@aicaa/db';
import {
  createDurableExecutionCoordinator,
  getExecutionLiveness,
  upsertExecutionLiveness,
  upsertExecutionTaskRun,
} from '@aicaa/db';
import {
  durableSpendSql,
  LIVENESS_STALE_MS,
  parseDurableSpendRow,
  parseSlotCount,
  SPEND_LIMITS_OFF,
  utcMonthWindow,
  type DurableSpendTotals,
} from '@aicaa/rocket-core';

import { createWakeLock, type WakeLock } from './caffeinate.js';
import { createSlotLauncher, type SlotLauncher } from './launcher.js';
import type { TaskQueue } from './queue.js';
import { claimHostApproval } from './approval-claim.js';
import type { OrgStopReason } from './org-stop.js';
import { readOrgStop, setOrgStop } from './org-stop.js';
import { createDurableUsage } from './usage-durable.js';
import type { GuestFirewallState } from './guest-firewall.js';
import type { LivePlanner } from './live-planner.js';
import { createExecutionHost, type ExecutionHost, type HostReport } from './worker.js';

export interface SessionOptions {
  readonly organizationId: string;
  readonly queue: TaskQueue;
  readonly workerId?: string;
  readonly slots?: 1 | 2 | 3;
  readonly root: string;
  readonly now: () => number;
  readonly launcher?: SlotLauncher;
  readonly wake?: WakeLock;
  readonly once?: boolean;
  readonly maxTicks?: number;
  readonly drive?: (host: ExecutionHost) => Promise<void>;
  readonly signal?: AbortSignal;
  readonly pollMs?: number;
  readonly maxPolls?: number;
  readonly guestFirewall?: () => Promise<GuestFirewallState>;
  readonly claimsSuspended?: () => boolean | Promise<boolean>;
  /** Live read-only Step 6 planner. Fixture runs leave this unset. */
  readonly livePlanner?: LivePlanner;
}

function runId(workerId: string, taskId: string): string {
  const joined = `${workerId}:${taskId}`;
  if (joined.length <= 64) return joined;
  return createHash('sha256').update(joined).digest('hex');
}

/**
 * One coordinator for the organization. Slot assignment stays inside it.
 * The durable port is what stop, kill, and host loss commit through.
 */
export async function runOnDatabase(db: DbClient, options: SessionOptions): Promise<HostReport> {
  const workerId = options.workerId ?? 'rocket-execution';
  const parsedSlots =
    options.slots === undefined
      ? parseSlotCount(undefined)
      : { ok: true as const, slots: options.slots };
  if (!parsedSlots.ok) throw new Error('slot_count');
  const spendCache = new Map<string, DurableSpendTotals | null>();
  const accounting = createDurableUsage(db, options.organizationId);
  const coordinator = await createDurableExecutionCoordinator(db, options.organizationId, {
    slots: parsedSlots.slots,
    workerId,
    root: options.root,
    // OD-3 (Dec 10, 2026): no per-task, monthly, or step spending cap. Usage accounting and the 150-action / 30-minute backstops still apply.
    limits: SPEND_LIMITS_OFF,
    spendSource: {
      read(taskId) {
        if (!spendCache.has(taskId)) return null;
        return spendCache.get(taskId) ?? null;
      },
    },
  });

  await options.queue.interruptOwnRunning(workerId);
  const existing = await getExecutionLiveness(db, workerId);
  if (
    existing &&
    existing.gracefulStopAt === null &&
    options.now() - existing.recordedAt.getTime() > LIVENESS_STALE_MS
  ) {
    coordinator.pulse(existing.recordedAt.getTime());
  }

  async function refreshSpend(): Promise<void> {
    const month = utcMonthWindow(new Date(options.now()));
    for (const task of coordinator.tasks()) {
      const executionId = accounting.executionId(task.id);
      const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
        durableSpendSql(),
        JSON.stringify(executionId ? [executionId] : []),
        options.organizationId,
        month.start.toISOString(),
        month.end.toISOString(),
      );
      const parsed = parseDurableSpendRow(rows[0]);
      spendCache.set(task.id, parsed.ok ? parsed.totals : null);
    }
  }

  async function afterTick(): Promise<void> {
    for (const row of coordinator.ledger()) await accounting.sync(row);
    const last = coordinator.liveness().at(-1);
    if (last) {
      await upsertExecutionLiveness(db, {
        workerId: last.workerId,
        recordedAt: new Date(last.recordedAtMs),
        gracefulStopAt: last.gracefulStopAtMs === null ? null : new Date(last.gracefulStopAtMs),
        slotCount: last.slotCount,
        busySlots: last.busySlots,
        waitingTasks: last.waitingTasks,
      });
    }
    for (const task of coordinator.tasks()) {
      if (task.status === 'queued' && task.slotIndex === null) continue;
      const queued = await options.queue.getByTaskId(options.organizationId, task.id);
      const reason = task.stopReason;
      await upsertExecutionTaskRun(db, {
        id: runId(workerId, task.id),
        workerId,
        taskId: task.id,
        slotIndex: task.slotIndex,
        status: task.status,
        capabilityId: queued?.capabilityId ?? 'execution-host',
        provider: queued?.provider ?? null,
        modelId: queued?.modelId ?? null,
        profileDir: task.profileDir ?? 'unassigned',
        runDir: task.runDir ?? 'unassigned',
        uidStart: task.uid?.hostStart ?? 0,
        uidCount: task.uid?.count ?? 0,
        stopReason: reason,
        restartedFrom: task.restartedFrom,
        updatedAt: new Date(options.now()),
      });
    }
  }

  const host = createExecutionHost({
    coordinator,
    queue: options.queue,
    organizationId: options.organizationId,
    workerId,
    launcher: options.launcher ?? createSlotLauncher({ root: options.root }),
    wake: options.wake ?? createWakeLock(),
    now: options.now,
    durable: true,
    beforeStep: refreshSpend,
    afterTick,
    approvals: {
      claim: (input, commit) => claimHostApproval(db, input, commit),
    },
    orgStop: {
      isSet: async () => (await readOrgStop(db, options.organizationId)) !== null,
      set: async (reason: OrgStopReason, atMs: number) => {
        await setOrgStop(db, options.organizationId, reason, new Date(atMs));
      },
    },
    guestFirewall: options.guestFirewall,
    claimsSuspended: options.claimsSuspended,
    livePlanner: options.livePlanner,
  });

  if (options.drive) await options.drive(host);
  else if (options.once) await host.tick();
  else {
    const signal = options.signal ?? new AbortController().signal;
    await host.serve({ signal, pollMs: options.pollMs, maxPolls: options.maxPolls });
  }
  return host.report();
}
