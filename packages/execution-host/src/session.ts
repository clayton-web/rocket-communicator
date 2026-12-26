import { createHash } from 'node:crypto';

import type { CoreStatus, DbClient } from '@aicaa/db';
import {
  createCoreApproval,
  createCoreAuditEvent,
  createDurableExecutionCoordinator,
  finishCoreExecution,
  getCoreExecutionForRequest,
  getCoreRequest,
  getExecutionLiveness,
  isPersistenceError,
  markCoreRequestStatus,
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
import {
  readConversationConfig,
  STEP6_ANSWER_NOTE_MAX,
  type ConversationConfig,
} from './conversation.js';
import { createSlotLauncher, type SlotLauncher } from './launcher.js';
import type { TaskQueue } from './queue.js';
import { claimHostApproval } from './approval-claim.js';
import type { OrgStopReason } from './org-stop.js';
import { readOrgStop, recordSpendOverrun, setOrgStop } from './org-stop.js';
import { createDurableUsage } from './usage-durable.js';
import type { GuestFirewallState } from './guest-firewall.js';
import { STEP6_READONLY_CAPABILITY, type LivePlanner } from './live-planner.js';
import { defaultStep6Spend, type Step6SpendConfig, type Step6SpendInvalid } from './step6-spend.js';
import { createExecutionHost, type ExecutionHost, type HostReport } from './worker.js';
import type { TransientFailureLog } from './transient-failures.js';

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
  /** Root's host stop file, read at shutdown. Live runs pass fileStopLatch(). */
  readonly fileLatch?: { isSet(): Promise<boolean> };
  /** Live read-only Step 6 planner. Fixture runs leave this unset. */
  readonly livePlanner?: LivePlanner;
  /** Step 6 expenditure ceiling. Omitted uses the US$2.40 supervised default. */
  readonly step6Spend?: Step6SpendConfig | Step6SpendInvalid;
  /** Conversation model settings. Omitted uses the default Responses API settings. */
  readonly conversation?: ConversationConfig;
  /** Sleep/wake correction: repeated transient-failure log. Absent: every loop error keeps the stop path. */
  readonly transientFailures?: TransientFailureLog;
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
  const step6Spend = options.step6Spend ?? defaultStep6Spend();
  const accounting = createDurableUsage(db, options.organizationId, {
    limitsFor(row) {
      if (row.capability !== STEP6_READONLY_CAPABILITY) return SPEND_LIMITS_OFF;
      return step6Spend.ok ? step6Spend.limits : { taskLimitUsd: 0, monthLimitUsd: 0 };
    },
    onOverrun: async (input) => {
      // A multi-step turn can settle above its up-front estimate and still sit
      // inside the task and monthly caps. Latch the org only when a cap is exceeded.
      if (step6Spend.ok) {
        const month = utcMonthWindow(new Date(options.now()));
        const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
          durableSpendSql(),
          JSON.stringify([input.executionId]),
          options.organizationId,
          month.start.toISOString(),
          month.end.toISOString(),
        );
        const parsed = parseDurableSpendRow(rows[0]);
        if (
          parsed.ok &&
          parsed.totals.taskUsd <= step6Spend.taskLimitUsd &&
          parsed.totals.organizationMonthUsd <= step6Spend.monthLimitUsd
        ) {
          await createCoreAuditEvent(db, {
            organizationId: options.organizationId,
            actorKind: 'system',
            ownerId: null,
            action: 'spend_reservation_overrun',
            outcome: 'recorded',
            requestId: input.requestId,
            executionId: input.executionId,
            correlationId: null,
            note: JSON.stringify({
              callSequence: input.callSequence,
              reservedUsd: input.overrun.reservedUsd,
              actualUsd: input.overrun.actualUsd,
              orgStop: null,
            }),
          });
          return;
        }
      }
      await recordSpendOverrun(db, options.organizationId, input);
    },
  });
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
      if (queued?.capabilityId === STEP6_READONLY_CAPABILITY) {
        await closeStep6Request(task.status, task.stopReason, task.report, task.id);
      }
    }
  }

  /**
   * Step 6 requests left open although their queue row was cancelled (a cancel that reached
   * a never-claimed task before onQueuedCancelled existed). Only definitively terminal rows:
   * the queue row is cancelled with no lease, and no other queue row for the task (including
   * a pending control) is queued, leased, running or interrupted (retryable), and no task run
   * is active. Anything else is left for the normal path. Runs once, before the first tick.
   */
  async function reconcileCancelledStep6(): Promise<void> {
    const rows = await db.$queryRawUnsafe<Array<{ task_id: string }>>(
      `
      SELECT q."task_id"
      FROM "execution_task_queue" q
      JOIN "core_request" r ON r."organization_id" = q."organization_id" AND r."id" = q."task_id"
      WHERE q."organization_id" = $1
        AND q."capability_id" = $2
        AND q."status" = 'cancelled'
        AND q."lease_owner" IS NULL
        AND r."status" IN ('pending', 'running')
        AND NOT EXISTS (
          SELECT 1 FROM "execution_task_queue" o
          WHERE o."organization_id" = q."organization_id"
            AND o."task_id" = q."task_id"
            AND o."id" <> q."id"
            AND o."status" IN ('queued', 'leased', 'running', 'interrupted')
        )
        AND NOT EXISTS (
          SELECT 1 FROM "execution_task_run" t
          WHERE (t."organization_id" = q."organization_id" OR t."organization_id" IS NULL)
            AND t."task_id" = q."task_id"
            AND t."status" IN ('queued', 'running', 'awaiting_approval')
        )
      ORDER BY q."task_id"
      LIMIT 100
      `,
      options.organizationId,
      STEP6_READONLY_CAPABILITY,
    );
    for (const row of rows) {
      // One row's failure is logged and skipped; the others are still reconciled.
      try {
        await closeCancelledStep6(row.task_id);
      } catch {
        console.error('step6_reconcile_close_failed');
      }
    }
  }

  /**
   * Close one cancelled Step 6 request. An outstanding reservation means the model call may
   * have been sent (a crash mid-call leaves the row leased, and cancelQueued cancels leased
   * rows), so it becomes uncertain first, as the reclaim path does (PR75 review F1). The
   * reservation is never released, and the ceiling logic is unchanged.
   */
  async function closeCancelledStep6(taskId: string): Promise<void> {
    if ((await accounting.priorStep6Reservation(taskId)) === 'outstanding') {
      await accounting.markStep6Uncertain(taskId);
    }
    await closeStep6Request('cancelled', 'cancelled', null, taskId);
  }

  async function closeStep6Request(
    status: string,
    stopReason: string | null,
    report: string | null,
    taskId: string,
  ): Promise<void> {
    if (status !== 'completed' && status !== 'failed' && status !== 'cancelled') return;
    let request: Awaited<ReturnType<typeof getCoreRequest>>;
    try {
      request = await getCoreRequest(db, options.organizationId, taskId);
    } catch (error) {
      if (isPersistenceError(error) && error.code === 'NOT_FOUND') return;
      throw error;
    }
    const terminal = new Set(['completed', 'failed', 'cancelled', 'outcome_uncertain']);
    if (terminal.has(request.status)) return;
    const split = report?.indexOf('\n') ?? -1;
    const kind = (split < 0 ? (report ?? status) : (report?.slice(0, split) ?? status)).slice(
      0,
      64,
    );
    const rawText = split < 0 || !report ? '' : report.slice(split + 1);
    const traceAt = rawText.indexOf('\n\n[tool-trace]\n');
    const text = traceAt < 0 ? rawText : rawText.slice(0, traceAt);
    const toolTrace = traceAt < 0 ? '' : rawText.slice(traceAt + '\n\n[tool-trace]\n'.length);
    const next: CoreStatus =
      kind === 'needs_gate'
        ? 'awaiting_approval'
        : status === 'completed'
          ? 'completed'
          : status === 'cancelled'
            ? 'cancelled'
            : 'failed';
    const execution = await getCoreExecutionForRequest(db, options.organizationId, taskId);
    const reference =
      text.length === 0 ? null : createHash('sha256').update(text).digest('hex').slice(0, 64);
    if (execution && (execution.status === 'running' || execution.status === 'pending')) {
      await finishCoreExecution(db, {
        organizationId: options.organizationId,
        executionId: execution.id,
        status: next,
        completedAt: new Date(options.now()),
        durationMs: Math.max(0, options.now() - execution.startedAt.getTime()),
        outcomeKind:
          next === 'awaiting_approval'
            ? 'needs_gate'
            : status === 'completed'
              ? kind
              : (stopReason ?? kind).slice(0, 64),
        verificationReference: reference,
        errorClass:
          next === 'awaiting_approval' || status === 'completed'
            ? null
            : (stopReason ?? kind).slice(0, 64),
        stepCount: 1,
        attempt: execution.attempt,
        isRetry: execution.isRetry,
      });
    }
    if (next === 'awaiting_approval' && execution) {
      const summary = (text || 'Owner approval is required before this action.').slice(0, 500);
      const digest = createHash('sha256').update(summary).digest('hex');
      await createCoreApproval(db, {
        organizationId: options.organizationId,
        requestId: taskId,
        executionId: execution.id,
        stepIndex: 0,
        actorId: request.actorId,
        actionHash: digest,
        permissionsHash: digest,
        actionType: 'conversation',
        targetOrigin: 'https://rocket.invalid',
        targetPath: '/approval',
        selector: null,
        elementIdentity: null,
        accessibleName: null,
        formAction: null,
        formMethod: null,
        payloadHash: digest,
        summary,
        expiresAt: new Date(options.now() + 15 * 60_000),
      });
    }
    await markCoreRequestStatus(db, options.organizationId, taskId, next);
    if (text.length > 0 && (kind === 'answer' || kind === 'browse' || kind === 'needs_gate')) {
      await createCoreAuditEvent(db, {
        organizationId: options.organizationId,
        actorKind: 'system',
        ownerId: null,
        action: 'step6_answer',
        outcome: 'recorded',
        requestId: taskId,
        executionId: execution?.id ?? null,
        correlationId: null,
        note: text.slice(0, STEP6_ANSWER_NOTE_MAX),
      });
    }
    if (toolTrace.length > 0) {
      await createCoreAuditEvent(db, {
        organizationId: options.organizationId,
        actorKind: 'system',
        ownerId: null,
        action: 'conversation_tools',
        outcome: 'recorded',
        requestId: taskId,
        executionId: execution?.id ?? null,
        correlationId: null,
        note: toolTrace.slice(0, 2_000),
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
    onQueuedCancelled: async (taskId) => {
      const queued = await options.queue.getByTaskId(options.organizationId, taskId);
      if (queued?.capabilityId !== STEP6_READONLY_CAPABILITY) return;
      await closeCancelledStep6(taskId);
    },
    fileLatch: options.fileLatch,
    transientFailures: options.transientFailures,
    reconnectDatabase: () => db.$disconnect(),
    livePlanner: options.livePlanner,
    step6Spend,
    conversation: options.conversation ?? readConversationConfig({}),
    readStep6Spend: async (taskId, nowMs) => {
      const month = utcMonthWindow(new Date(nowMs));
      const executionId = accounting.executionId(taskId);
      const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
        durableSpendSql(),
        JSON.stringify(executionId ? [executionId] : []),
        options.organizationId,
        month.start.toISOString(),
        month.end.toISOString(),
      );
      const parsed = parseDurableSpendRow(rows[0]);
      return parsed.ok ? parsed.totals : null;
    },
    commitSpend: (row) => accounting.sync(row),
    priorStep6Reservation: (taskId) => accounting.priorStep6Reservation(taskId),
    markStep6Uncertain: (taskId) => accounting.markStep6Uncertain(taskId),
  });

  // A failing reconcile never blocks the start (PR75 review F2). Stop checks are untouched.
  try {
    await reconcileCancelledStep6();
  } catch {
    console.error('step6_reconcile_failed');
  }
  if (options.drive) await options.drive(host);
  else if (options.once) await host.tick();
  else {
    const signal = options.signal ?? new AbortController().signal;
    await host.serve({ signal, pollMs: options.pollMs, maxPolls: options.maxPolls });
  }
  return host.report();
}
