import {
  LIVENESS_STALE_MS,
  maxReservationNano,
  nanoToUsd,
  type DispatchNote,
  type DurableSpendTotals,
  type ExecutionTaskInput,
  type LivenessRecord,
  type ScriptedTurn,
  type ScriptedUsage,
  type SpendLedgerRow,
  type Step6NoteInput,
  type Step6ReservationInput,
  type TaskView,
} from '@aicaa/rocket-core';
import { ACTION_TTL_MS, methodAfterRedirect } from '@aicaa/s2-action';

import { createWakeLock, type WakeLock } from './caffeinate.js';
import { deriveOperationKey, type IntendedOperation } from './operation-key.js';
import type { SlotLaunchRequest, SlotLauncher } from './launcher.js';
import type { QueueControl, QueuedTask, TaskQueue } from './queue.js';
import { createMemoryUsage, type UsageEntry, type UsageRecorder } from './usage.js';
import type { GuestFirewallState } from './guest-firewall.js';
import {
  STEP6_READONLY_CAPABILITY,
  type LivePlanner,
  type Step6Outcome,
  type Step6TokenUsage,
} from './live-planner.js';
import { defaultStep6Spend, type Step6SpendConfig, type Step6SpendInvalid } from './step6-spend.js';
import {
  CONVERSATION_RESERVED_MODEL_CALLS,
  conversationReservedInputTokens,
  conversationReservedOutputTokens,
  conversationReservedWebSearchNano,
  conversationSynthesisReservedInputTokens,
  parseConversationPayload,
  payloadFromObjective,
  readConversationConfig,
  type ConversationConfig,
  type ConversationPayload,
} from './conversation.js';
import { classifyDatabaseError } from './db-transient.js';
import { TRANSIENT_FAILURE_LIMIT, type TransientFailureLog } from './transient-failures.js';

export const APPROVAL_WINDOW_MS = ACTION_TTL_MS;
export const LEASE_MS = LIVENESS_STALE_MS;
export const POLL_MS = 5_000;
export const POLL_MS_MIN = 250;
export const POLL_MS_MAX = 5_000;

/** Optional faster queue pickup. Unset keeps the 5 s default. */
export function readPollMs(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const raw = env.CORE_EXECUTION_POLL_MS?.trim() ?? '';
  if (!/^[1-9]\d*$/.test(raw)) return POLL_MS;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < POLL_MS_MIN || parsed > POLL_MS_MAX) return POLL_MS;
  return parsed;
}

const APPROVAL_ID = /^[A-Za-z0-9_.:~-]{1,64}$/;

const TERMINAL = new Set(['completed', 'cancelled', 'interrupted', 'failed']);

export interface HostCoordinator {
  readonly slotCount: number;
  submit(
    input: ExecutionTaskInput,
  ): { ok: true; status: TaskView['status'] } | { ok: false; reason: string };
  cancel(
    taskId: string,
  ):
    | Promise<{ ok: true; status: TaskView['status'] } | { ok: false; reason: string }>
    | { ok: true; status: TaskView['status'] }
    | { ok: false; reason: string };
  stopEverything(nowMs: number):
    | Promise<{ readonly cancelled: readonly string[] }>
    | {
        readonly cancelled: readonly string[];
      };
  /**
   * Operational shutdown only: cancel active tasks with the emergency-stop preservation
   * without recording a stop. A coordinator without it always gets the stop path.
   */
  interruptAll?(
    nowMs: number,
  ): Promise<{ readonly cancelled: readonly string[] }> | { readonly cancelled: readonly string[] };
  kill(): Promise<void> | void;
  step(nowMs: number): Promise<void> | void;
  approve(taskId: string, nowMs: number): { ok: true } | { ok: false; reason: string };
  reconcile(
    taskId: string,
    callSequence: number,
    usage: ScriptedUsage,
  ): { ok: true } | { ok: false; reason: string };
  task(id: string): TaskView | null;
  tasks(): readonly TaskView[];
  slots(): readonly { readonly index: number; readonly taskId: string | null }[];
  ledger(): readonly SpendLedgerRow[];
  dispatches(): readonly DispatchNote[];
  liveness(): readonly LivenessRecord[];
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
  uncertainStep6(
    taskId: string,
    status: 'completed' | 'failed' | 'cancelled',
    reason: string | null,
    report: string | null,
  ): { ok: true } | { ok: false; reason: string };
  noteStep6(input: Step6NoteInput): { ok: true } | { ok: false; reason: string };
}

export interface ExecutionHostOptions {
  readonly coordinator: HostCoordinator;
  readonly queue: TaskQueue;
  readonly organizationId: string;
  readonly workerId: string;
  /** Scripted test fixture; absent on live hosts. */
  readonly launcher?: SlotLauncher;
  readonly wake?: WakeLock;
  readonly usage?: UsageRecorder;
  readonly now: () => number;
  readonly durable?: boolean;
  readonly beforeStep?: () => Promise<void>;
  readonly afterTick?: () => Promise<void>;
  /** Missing claim refuses the approve control. An unsigned row cannot advance a step. */
  readonly approvals?: ApprovalVerifier;
  /**
   * Required. Live hosts read the root attestation. A missing checker is
   * treated as unverified so a caller cannot skip the check by omission.
   */
  readonly guestFirewall?: () => Promise<GuestFirewallState>;
  /**
   * Root's first-failure flag. While true no task is claimed or launched and
   * in-flight gates refuse consequential forwards. A throw counts as true.
   */
  readonly claimsSuspended?: () => boolean | Promise<boolean>;
  /** A never-claimed task whose queue row this worker just cancelled. Closes its request. */
  readonly onQueuedCancelled?: (taskId: string) => Promise<void>;
  /**
   * Root's host stop file (/var/lib/rocket/org-stop). Read only at shutdown: a set or
   * unreadable file makes SIGTERM a stop. Start refusal stays with ExecCondition.
   */
  readonly fileLatch?: { isSet(): Promise<boolean> };
  /** Organization stop latch. While set, consequential work is not claimed or launched. */
  readonly orgStop?: {
    isSet(): Promise<boolean>;
    set(reason: 'stop_everything' | 'kill' | 'shutdown', atMs: number): Promise<void>;
  };
  /**
   * Read-only Step 6 planner. Absent means that capability is refused.
   * The planner itself also refuses while the org-stop latch is set.
   */
  readonly livePlanner?: LivePlanner;
  /** Spend ceiling for Step 6. Omitted uses the US$2.40 supervised default. */
  readonly step6Spend?: Step6SpendConfig | Step6SpendInvalid;
  /** Conversation model settings. Omitted uses medium reasoning and the default output cap. */
  readonly conversation?: ConversationConfig;
  /** Durable totals. A null result refuses the call. Omitted uses the in-memory ledger. */
  readonly readStep6Spend?: (
    taskId: string,
    nowMs: number,
  ) => Promise<DurableSpendTotals | null> | DurableSpendTotals | null;
  /** Persist an outstanding reservation before the call, then the settled row. */
  readonly commitSpend?: (row: SpendLedgerRow) => Promise<void>;
  /** A commitment already stored for this Step 6 request, if any. */
  readonly priorStep6Reservation?: (taskId: string) => Promise<string | null>;
  /** Move an outstanding Step 6 commitment to uncertain. It keeps counting. */
  readonly markStep6Uncertain?: (taskId: string) => Promise<void>;
  /**
   * Sleep/wake correction: a transient database error in the serve loop takes the
   * operational shutdown (no latch) when no stop is present, unless the repeated-failure
   * log reaches TRANSIENT_FAILURE_LIMIT in its window. Absent: every error keeps the stop path.
   */
  readonly transientFailures?: TransientFailureLog;
  /**
   * Drop a dead database connection so the next query reconnects. Prisma keeps a
   * connection the server closed unusable until $disconnect (verified on PG17).
   */
  readonly reconnectDatabase?: () => Promise<void>;
}

export interface HostedRedirect {
  readonly taskId: string;
  readonly operationKey: string;
  readonly digest: string | null;
}

export interface HostReport {
  readonly durable: boolean;
  readonly slots: number;
  readonly launches: readonly SlotLaunchRequest[];
  readonly usage: readonly UsageEntry[];
  readonly redirects: readonly HostedRedirect[];
  readonly reasons: Readonly<Record<string, string>>;
  readonly tasks: readonly TaskView[];
  readonly dispatches: readonly DispatchNote[];
  readonly halted: boolean;
  readonly graceful: boolean;
  /** Set when shutdown could not write execution_org_stop. Scenarios were still stopped. */
  readonly stopWriteError: string | null;
  readonly step6: readonly {
    readonly taskId: string;
    readonly outcome: Step6Outcome;
  }[];
}

export interface ExecutionHost {
  tick(): Promise<void>;
  /** Drain queued scripted turns. Tests use this. A live host uses serve. */
  runUntilIdle(maxTicks?: number): Promise<void>;
  /** Poll until the signal aborts, including while the queue is idle. */
  serve(input: { signal: AbortSignal; pollMs?: number; maxPolls?: number }): Promise<void>;
  shutdown(nowMs: number): Promise<void>;
  ticks(): number;
  reconcile(
    taskId: string,
    callSequence: number,
    usage: ScriptedUsage,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  report(): HostReport;
}

export interface ApprovalVerifier {
  claim(
    input: {
      readonly organizationId: string;
      readonly taskId: string;
      readonly approvalId: string;
      readonly operationKey: string | null;
      readonly nowMs: number;
    },
    commit: () => boolean,
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        reason: 'approval_unverified' | 'approval_mismatch' | 'approval_reused' | 'expired';
      }
  >;
}

function operationOf(row: QueuedTask): IntendedOperation | null {
  if (!row.method || !row.targetUrl) return null;
  return {
    actionKind: row.actionKind,
    method: row.method,
    target: row.targetUrl,
    recipient: row.recipient,
    thread: row.threadRef,
  };
}

function boundTurns(
  row: QueuedTask,
): { turns: ScriptedTurn[]; operation: IntendedOperation | null } | null {
  if (row.turns.length > 200) return null;
  const operation = operationOf(row);
  const consequential = row.turns.some((turn) => turn.consequential);
  if (consequential && !operation) return null;
  if (!operation || !consequential) {
    return { turns: row.turns.map((turn) => ({ ...turn })), operation };
  }
  let key: string;
  try {
    key = deriveOperationKey(operation);
  } catch {
    return null;
  }
  return {
    operation,
    turns: row.turns.map((turn) => {
      if (!turn.consequential) return { ...turn };
      return { ...turn, consequential: { ...turn.consequential, key } };
    }),
  };
}

export function createExecutionHost(options: ExecutionHostOptions): ExecutionHost {
  const wake = options.wake ?? createWakeLock();
  const usage = options.usage ?? createMemoryUsage();
  const coordinator = options.coordinator;
  const queue = options.queue;
  const launcher = options.launcher;
  const launches: SlotLaunchRequest[] = [];
  const redirects: HostedRedirect[] = [];
  const reasons = new Map<string, string>();
  const operations = new Map<string, IntendedOperation>();
  const inflight = new Map<string, Promise<void>>();
  let tickCount = 0;
  const scenarios = new Map<string, string | null>();
  const queueIds = new Map<string, string>();
  const launched = new Set<string>();
  const finished = new Set<string>();
  const approvalStarted = new Map<string, number>();
  let halted = false;
  let graceful = false;
  let stopWriteError: string | null = null;
  let shutdownSignal: AbortSignal | null = null;
  const step6: { taskId: string; outcome: Step6Outcome }[] = [];

  function remember(taskId: string, reason: string): void {
    if (!reasons.has(taskId)) reasons.set(taskId, reason);
  }

  /** A completed task keeps its outcome. launch_failed must not replace it. */
  function dropCompletedLaunchFailure(): void {
    for (const task of coordinator.tasks()) {
      if (task.status === 'completed' && reasons.get(task.id) === 'launch_failed') {
        reasons.delete(task.id);
      }
    }
  }

  async function syncUsage(): Promise<void> {
    for (const row of coordinator.ledger()) {
      await usage.record({
        taskId: row.taskId,
        callSequence: row.callSequence,
        state: row.state,
        costNano: row.costNano,
        provider: row.provider,
        model: row.model,
        capability: row.capability,
        inputTokens: row.inputTokens,
        cachedInputTokens: row.cachedInputTokens,
        outputTokens: row.outputTokens,
        providerReportedUsd: row.providerReportedUsd,
        measurement: row.measurement,
        pricingVersion: row.pricingVersion,
      });
    }
    for (const task of coordinator.tasks()) {
      if (task.providerCalls > 0 && !coordinator.ledger().some((row) => row.taskId === task.id)) {
        throw new Error('usage_missing');
      }
    }
  }

  async function readLatch(): Promise<'clear' | 'set' | 'unreadable'> {
    if (!options.orgStop) return 'clear';
    try {
      return (await options.orgStop.isSet()) ? 'set' : 'clear';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`execution_org_stop read failed: ${message}`);
      return 'unreadable';
    }
  }

  /** An external latch cancels in-flight work the same way stop_everything does. */
  async function holdForExternalLatch(now: number): Promise<void> {
    const live = coordinator
      .tasks()
      .some(
        (task) =>
          task.status === 'queued' ||
          task.status === 'running' ||
          task.status === 'awaiting_approval',
      );
    options.launcher?.stop?.();
    halted = true;
    if (!live) return;
    graceful = true;
    await coordinator.stopEverything(now);
  }

  async function recordOrgStop(
    reason: 'stop_everything' | 'kill' | 'shutdown',
    nowMs: number,
  ): Promise<void> {
    try {
      await options.orgStop?.set(reason, nowMs);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stopWriteError = message;
      console.error(`execution_org_stop write failed: ${message}`);
    }
  }

  async function applyControl(control: QueueControl, now: number): Promise<void> {
    if (control.kind === 'stop_everything') {
      options.launcher?.stop?.();
      halted = true;
      graceful = true;
      await coordinator.stopEverything(now);
      await recordOrgStop('stop_everything', now);
      return;
    }
    if (control.kind === 'kill') {
      options.launcher?.stop?.();
      await coordinator.kill();
      if (options.orgStop) halted = true;
      await recordOrgStop('kill', now);
      return;
    }
    const taskId = control.taskId;
    if (!taskId) return;
    if (control.kind === 'cancel') {
      if (coordinator.task(taskId)) {
        await cancelTask(taskId, 'cancelled');
        return;
      }
      const outcome = await queue.cancelQueued(options.organizationId, taskId);
      remember(taskId, outcome);
      if (outcome === 'cancelled') {
        try {
          await options.onQueuedCancelled?.(taskId);
        } catch {
          // Bookkeeping only (PR75 review F2): the row is already cancelled, and the next
          // start's reconcile retries the closure. Never let it stop the control or the tick.
          console.error('step6_cancel_close_failed');
        }
      }
      return;
    }
    if (control.kind === 'approve') {
      const gate = await readLatch();
      if (gate !== 'clear') {
        if (gate === 'set') await holdForExternalLatch(now);
        return;
      }
      const started = approvalStarted.get(taskId);
      if (started === undefined || now - started > APPROVAL_WINDOW_MS) {
        await cancelTask(taskId, 'approval_window');
        approvalStarted.delete(taskId);
        return;
      }
      const approvalId = control.approvalId;
      if (!approvalId || !APPROVAL_ID.test(approvalId)) {
        remember(taskId, 'approval_unverified');
        return;
      }
      const operation = operations.get(taskId);
      const decision = await options.approvals?.claim(
        {
          organizationId: options.organizationId,
          taskId,
          approvalId,
          operationKey: operation ? deriveOperationKey(operation) : null,
          nowMs: now,
        },
        () => coordinator.approve(taskId, now).ok,
      );
      if (!decision?.ok) {
        remember(taskId, decision?.reason ?? 'approval_unverified');
        return;
      }
      approvalStarted.delete(taskId);
      return;
    }
    const current = operations.get(taskId);
    if (
      control.redirectStatus === null ||
      !control.redirectMethod ||
      !control.redirectUrl ||
      !current
    ) {
      await cancelTask(taskId, 'redirect_refused');
      return;
    }
    let next: string;
    let currentKey: string;
    try {
      const method = methodAfterRedirect(control.redirectStatus, control.redirectMethod);
      next = deriveOperationKey({ ...current, method, target: control.redirectUrl });
      currentKey = deriveOperationKey(current);
    } catch {
      await cancelTask(taskId, 'redirect_refused');
      return;
    }
    if (next !== currentKey) {
      await cancelTask(taskId, 'redirect_refused');
      return;
    }
    redirects.push({ taskId, operationKey: next, digest: control.redirectDigest });
  }

  async function cancelTask(taskId: string, reason: string): Promise<void> {
    options.launcher?.abort?.(taskId);
    remember(taskId, reason);
    await coordinator.cancel(taskId);
  }

  async function expireApprovals(now: number): Promise<void> {
    for (const [taskId, started] of approvalStarted) {
      if (now - started <= APPROVAL_WINDOW_MS) continue;
      await cancelTask(taskId, 'approval_window');
      approvalStarted.delete(taskId);
    }
  }

  function abortTerminalInFlight(): void {
    for (const task of coordinator.tasks()) {
      if (!inflight.has(task.id) || !TERMINAL.has(task.status)) continue;
      options.launcher?.abort?.(task.id);
    }
  }

  let suspendedBefore = false;

  async function readSuspension(): Promise<boolean> {
    let suspended = true;
    try {
      suspended = options.claimsSuspended ? await options.claimsSuspended() : false;
    } catch {
      suspended = true;
    }
    if (suspended !== suspendedBefore) {
      console.error(suspended ? 'guest_firewall_suspended' : 'guest_firewall_resumed');
    }
    suspendedBefore = suspended;
    options.launcher?.pauseForwards?.(suspended);
    return suspended;
  }

  async function requireFirewall(): Promise<void> {
    let status: GuestFirewallState = 'unverified';
    try {
      if (options.guestFirewall) status = await options.guestFirewall();
    } catch {
      status = 'unverified';
    }
    if (status === 'present') return;
    halted = true;
    const code = status === 'missing' ? 'guest_firewall_missing' : 'guest_firewall_unverified';
    console.error(code);
    throw new Error(code);
  }

  function step6Objective(row: QueuedTask): string {
    const parts: string[] = [];
    if (row.threadRef) parts.push(row.threadRef);
    for (const turn of row.turns) {
      if (turn.signals.domText) parts.push(turn.signals.domText);
    }
    return parts.join('\n').trim();
  }

  function spendTotalsFromLedger(): DurableSpendTotals {
    const spent = coordinator.ledger().reduce((sum, row) => {
      if (row.state === 'released') return sum;
      if (row.state !== 'outstanding' && row.state !== 'settled' && row.state !== 'uncertain') {
        return sum;
      }
      return sum + row.costNano;
    }, 0);
    const usd = nanoToUsd(spent);
    return { taskUsd: usd, organizationMonthUsd: usd, globalMonthUsd: usd };
  }

  function step6Report(kind: string, text: string, toolTrace?: string): string {
    const body = text.length > 0 ? `${kind}\n${text}` : kind;
    return toolTrace && toolTrace.length > 0 ? `${body}\n\n[tool-trace]\n${toolTrace}` : body;
  }

  function usageFor(reported: Step6TokenUsage): ScriptedUsage {
    return {
      inputTokens: reported.inputTokens,
      ...(reported.cachedInputTokens === null
        ? {}
        : { cachedInputTokens: reported.cachedInputTokens }),
      outputTokens: reported.outputTokens,
      source: 'provider',
      ...(typeof reported.toolFeeNano === 'number' ? { toolFeeNano: reported.toolFeeNano } : {}),
    };
  }

  async function commitRow(taskId: string): Promise<void> {
    const row = coordinator.ledger().find((item) => item.taskId === taskId);
    if (row && options.commitSpend) await options.commitSpend(row);
  }

  function refuseStep6(row: QueuedTask, reason: string): void {
    coordinator.noteStep6({
      taskId: row.taskId,
      capability: row.capabilityId,
      provider: 'openai',
      model: options.livePlanner?.model ?? 'gpt-6.2-sol',
      status: 'failed',
      reason,
      report: step6Report('failed', reason),
    });
    remember(row.taskId, reason);
  }

  /** Native conversation payload, or a single-turn payload built from the queued owner text. */
  function conversationPayloadOf(row: QueuedTask): ConversationPayload | null {
    return (
      parseConversationPayload(row.turns[0]?.signals.extractedData ?? null) ??
      payloadFromObjective(step6Objective(row))
    );
  }

  async function answerStep6(row: QueuedTask): Promise<void> {
    const gate = await readLatch();
    if (gate !== 'clear' || !options.livePlanner) {
      if (gate === 'clear') refuseStep6(row, 'planner_disabled');
      else {
        halted = true;
        remember(row.taskId, 'org_stop');
      }
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const spend = options.step6Spend ?? defaultStep6Spend();
    if (!spend.ok) {
      refuseStep6(row, spend.reason);
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const prior = await options.priorStep6Reservation?.(row.taskId);
    if (prior) {
      if (prior === 'outstanding') await options.markStep6Uncertain?.(row.taskId);
      refuseStep6(row, 'already_reserved');
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const model = options.livePlanner.model ?? 'gpt-6.2-sol';
    const conversation = conversationPayloadOf(row);
    if (!conversation) {
      refuseStep6(row, 'missing-objective');
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const conversationConfig = options.conversation ?? readConversationConfig({});
    const conversationNowMs = options.now();
    let reservationNano = 0;
    try {
      // Worst case: the reserved model calls plus web search fees. Settlement uses
      // the provider-reported usage of the calls made.
      const reservedOutput = conversationReservedOutputTokens(conversationConfig.maxOutputTokens);
      const first = maxReservationNano({
        provider: 'openai',
        model,
        inputTokens: conversationReservedInputTokens(conversation, conversationNowMs),
        maxOutputTokens: reservedOutput,
        concurrency: spend.concurrency,
        retries: spend.attempts,
      }).nano;
      const follow = maxReservationNano({
        provider: 'openai',
        model,
        inputTokens: conversationSynthesisReservedInputTokens(conversation, conversationNowMs),
        maxOutputTokens: reservedOutput,
        concurrency: spend.concurrency,
        retries: spend.attempts,
      }).nano;
      reservationNano =
        first +
        follow * (CONVERSATION_RESERVED_MODEL_CALLS - 1) +
        conversationReservedWebSearchNano(conversationConfig.webSearch !== false);
      if (!Number.isSafeInteger(reservationNano)) throw new Error('reservation');
    } catch {
      refuseStep6(row, 'unpriced');
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const totals = options.readStep6Spend
      ? await options.readStep6Spend(row.taskId, options.now())
      : spendTotalsFromLedger();
    if (!totals) {
      refuseStep6(row, 'malformed');
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const reserved = coordinator.reserveStep6({
      taskId: row.taskId,
      capability: row.capabilityId,
      provider: 'openai',
      model,
      reservationNano,
      totals,
      limits: spend.limits,
      nowMs: options.now(),
    });
    if (!reserved.ok) {
      if (reserved.reason === 'stopped') {
        halted = true;
        remember(row.taskId, 'org_stop');
        return;
      }
      refuseStep6(row, reserved.reason);
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    try {
      await commitRow(row.taskId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message === 'usage_already_reserved') {
        coordinator.uncertainStep6(
          row.taskId,
          'failed',
          'already_reserved',
          step6Report('failed', 'already_reserved'),
        );
        remember(row.taskId, 'already_reserved');
        await queue.finish(row.id, options.workerId, 'refused');
        return;
      }
      coordinator.releaseStep6(
        row.taskId,
        'failed',
        'spend_limit',
        step6Report('failed', 'spend_limit'),
      );
      try {
        await commitRow(row.taskId);
      } catch {
        // The durable reservation was already refused.
      }
      remember(row.taskId, 'spend_limit');
      await queue.finish(row.id, options.workerId, 'refused');
      return;
    }
    const stop = new AbortController();
    let cancelRequested = false;
    const beat = setInterval(() => {
      void heartbeat(options.now());
    }, 15_000);
    const watch = setInterval(() => {
      void readLatch().then((next) => {
        if (next !== 'clear') stop.abort();
      });
      void queue.pendingCancel(options.organizationId, row.taskId).then((pending) => {
        if (pending) {
          cancelRequested = true;
          stop.abort();
        }
      });
    }, 50);
    let outcome: Step6Outcome;
    try {
      outcome = await options.livePlanner.answer({
        signal: stop.signal,
        conversation: {
          payload: conversation,
          requestId: row.taskId,
          reasoning: conversationConfig.reasoning,
          maxOutputTokens: conversationConfig.maxOutputTokens,
          nowMs: conversationNowMs,
          webSearch: conversationConfig.webSearch !== false,
          ...(conversationConfig.compact ? { compact: true as const } : {}),
          ...(typeof spend.limits.taskLimitUsd === 'number'
            ? { taskLimitUsd: spend.limits.taskLimitUsd }
            : {}),
        },
      });
    } finally {
      clearInterval(watch);
      clearInterval(beat);
    }
    step6.push({ taskId: row.taskId, outcome });
    const text =
      outcome.kind === 'answer'
        ? outcome.text
        : outcome.kind === 'browse'
          ? (outcome.answer ?? outcome.excerpt)
          : outcome.kind === 'refused'
            ? outcome.reason
            : '';
    const neverSent =
      (outcome.kind === 'stopped' && outcome.sent === false) ||
      (outcome.kind === 'refused' && outcome.reason === 'missing-objective');
    if (outcome.kind === 'stopped' || cancelRequested) {
      // The host signal alone (SIGTERM, no stop present) is a shutdown, not an org stop.
      const shutdownOnly =
        !cancelRequested && shutdownSignal?.aborted === true && !(await stopPresent());
      const orgStop = !cancelRequested && !shutdownOnly;
      if (orgStop) halted = true;
      const reason = orgStop ? 'org_stop' : shutdownOnly ? 'shutdown' : 'cancelled';
      if (outcome.usage) {
        coordinator.settleStep6(
          row.taskId,
          usageFor(outcome.usage),
          step6Report(orgStop ? 'stopped' : 'cancelled', text),
          { status: 'cancelled', reason },
        );
      } else if (neverSent) {
        coordinator.releaseStep6(
          row.taskId,
          'cancelled',
          reason,
          step6Report(orgStop ? 'stopped' : 'cancelled', text),
        );
      } else {
        coordinator.uncertainStep6(
          row.taskId,
          'cancelled',
          reason,
          step6Report(orgStop ? 'stopped' : 'cancelled', text),
        );
      }
      await commitRow(row.taskId);
      remember(row.taskId, reason);
      await queue.finish(row.id, options.workerId, orgStop ? 'refused' : 'cancelled');
      return;
    }
    const kind = outcome.kind;
    if (outcome.usage) {
      coordinator.settleStep6(
        row.taskId,
        usageFor(outcome.usage),
        step6Report(kind, text, outcome.toolTrace),
        outcome.kind === 'refused'
          ? { status: 'failed', reason: outcome.reason }
          : { status: 'completed', reason: null },
      );
    } else if (neverSent) {
      coordinator.releaseStep6(
        row.taskId,
        'failed',
        outcome.kind === 'refused' ? outcome.reason : kind,
        step6Report(kind, text),
      );
    } else {
      coordinator.uncertainStep6(
        row.taskId,
        outcome.kind === 'refused' ? 'failed' : 'completed',
        outcome.kind === 'refused' ? outcome.reason : null,
        step6Report(kind, text),
      );
    }
    await commitRow(row.taskId);
    if (outcome.kind === 'answer' || outcome.kind === 'browse') {
      await queue.finish(row.id, options.workerId, 'finished');
      return;
    }
    await queue.finish(row.id, options.workerId, 'refused');
    remember(row.taskId, outcome.reason);
  }

  async function claimTasks(now: number): Promise<void> {
    const free = coordinator.slots().filter((slot) => slot.taskId === null).length;
    if (free <= 0) return;
    const claimed = await queue.claim({
      organizationId: options.organizationId,
      workerId: options.workerId,
      limit: free,
      nowMs: now,
      leaseMs: LEASE_MS,
    });
    for (const row of claimed) {
      // The confined S2 cycle is retired. No live host runs scripted or scenario rows.
      if (row.scenario !== null || (!launcher && row.capabilityId !== STEP6_READONLY_CAPABILITY)) {
        remember(row.taskId, 'legacy-execution-retired');
        await queue.finish(row.id, options.workerId, 'refused');
        continue;
      }
      if (row.capabilityId === STEP6_READONLY_CAPABILITY) {
        await answerStep6(row);
        continue;
      }
      const bound = boundTurns(row);
      if (!bound) {
        await queue.finish(row.id, options.workerId, 'refused');
        continue;
      }
      const submitted = coordinator.submit({
        id: row.taskId,
        capability: row.capabilityId,
        provider: row.provider ?? undefined,
        model: row.modelId ?? undefined,
        turns: bound.turns,
        baseline: row.baseline ?? undefined,
      });
      if (!submitted.ok) {
        await queue.finish(row.id, options.workerId, 'refused');
        continue;
      }
      if (bound.operation) operations.set(row.taskId, bound.operation);
      scenarios.set(row.taskId, row.scenario);
      queueIds.set(row.taskId, row.id);
      await queue.markRunning(row.id, options.workerId, now, LEASE_MS);
    }
  }

  function launchAssigned(): void {
    if (!launcher) return;
    for (const task of coordinator.tasks()) {
      if (launched.has(task.id) || inflight.has(task.id)) continue;
      if (task.slotIndex === null || !task.profileDir || !task.runDir || !task.uid) continue;
      launched.add(task.id);
      if (task.status === 'running' || task.status === 'awaiting_approval') wake.acquire(task.id);
      const request: SlotLaunchRequest = {
        taskId: task.id,
        slotIndex: task.slotIndex,
        profileDir: task.profileDir,
        runDir: task.runDir,
        uidStart: task.uid.hostStart,
        uidCount: task.uid.count,
        scenario: scenarios.get(task.id) ?? null,
      };
      launches.push(request);
      const pending = launcher.launch(request).then(
        (result) => {
          inflight.delete(task.id);
          if (coordinator.task(task.id)?.status === 'completed') return;
          if (!result.ok) remember(task.id, 'launch_failed');
        },
        () => {
          inflight.delete(task.id);
          if (coordinator.task(task.id)?.status === 'completed') return;
          remember(task.id, 'launch_failed');
        },
      );
      inflight.set(task.id, pending);
    }
  }

  function trackApprovals(now: number): void {
    for (const task of coordinator.tasks()) {
      if (task.status === 'awaiting_approval') {
        if (!approvalStarted.has(task.id)) approvalStarted.set(task.id, now);
      } else {
        approvalStarted.delete(task.id);
      }
    }
  }

  async function finishTerminal(): Promise<void> {
    for (const task of coordinator.tasks()) {
      if (!TERMINAL.has(task.status)) continue;
      const id = queueIds.get(task.id);
      if (!id || finished.has(id)) continue;
      finished.add(id);
      const reason = reasons.get(task.id) ?? task.stopReason;
      const status =
        task.status === 'interrupted' || reason === 'host_lost'
          ? 'interrupted'
          : task.status === 'cancelled'
            ? 'cancelled'
            : 'finished';
      await queue.finish(id, options.workerId, status);
    }
  }

  function releaseWake(): void {
    for (const taskId of wake.active()) {
      const task = coordinator.task(taskId);
      if (!task || (task.status !== 'running' && task.status !== 'awaiting_approval')) {
        wake.release(taskId);
      }
    }
  }

  async function heartbeat(now: number): Promise<void> {
    const last = coordinator.liveness().at(-1);
    const busy = coordinator.slots().filter((slot) => slot.taskId !== null).length;
    const waiting = coordinator.tasks().filter((task) => task.status === 'queued').length;
    await queue.heartbeat({
      workerId: options.workerId,
      nowMs: now,
      leaseMs: LEASE_MS,
      gracefulStopAtMs: last?.gracefulStopAtMs ?? (graceful ? now : null),
      slotCount: coordinator.slotCount,
      busySlots: busy,
      waitingTasks: waiting,
    });
  }

  /** Any stop the worker knows of. Unreadable counts as present (fail closed). */
  async function stopPresent(): Promise<boolean> {
    if (graceful) return true;
    if (coordinator.liveness().some((row) => row.gracefulStopAtMs !== null)) return true;
    if ((await readLatch()) !== 'clear') return true;
    if (!options.fileLatch) return false;
    try {
      return await options.fileLatch.isSet();
    } catch {
      return true;
    }
  }

  async function drain(): Promise<void> {
    await heartbeat(options.now());
    while (inflight.size > 0) {
      await Promise.race([
        Promise.allSettled([...inflight.values()]),
        new Promise<void>((resolve) => setTimeout(resolve, 20)),
      ]);
      await heartbeat(options.now());
    }
    await finishTerminal();
  }

  /**
   * 'stop' latches the organization (stop_everything semantics, exit 77). 'operational'
   * is SIGTERM or SIGINT: it latches nothing only when no stop is present before or
   * after the drain and nothing halted the worker. Otherwise, and on any error on the
   * operational path, it falls back to 'stop'.
   * It never deletes or overrides a stop.
   */
  async function shutdown(nowMs: number, mode: 'stop' | 'operational' = 'stop'): Promise<void> {
    options.launcher?.stop?.();
    let operationalFailed = false;
    if (mode === 'operational' && coordinator.interruptAll !== undefined) {
      // Fail-safe (PR73 review F1): any error on the operational path takes the stop path.
      try {
        if (!halted && !(await stopPresent())) {
          await coordinator.interruptAll(nowMs);
          await drain();
          if (!halted && !(await stopPresent())) {
            await heartbeat(options.now());
            await options.afterTick?.();
            return;
          }
        }
      } catch {
        operationalFailed = true;
      }
    }
    halted = true;
    try {
      if (!graceful) {
        await coordinator.stopEverything(nowMs);
        graceful = true;
      }
      await recordOrgStop('shutdown', nowMs);
      await drain();
      await heartbeat(options.now());
      await options.afterTick?.();
    } catch (error) {
      // After an operational-path error the same fault can break the drain again. The org
      // stop row is written before the drain; return halted so the exit is 77 and
      // ExecStopPost writes the host stop file, instead of throwing and exiting 1.
      if (!operationalFailed) throw error;
    }
  }

  /**
   * Sleep/wake correction. Every serve-loop error is logged with its class (fixed
   * tokens only). A transient database error takes the operational shutdown only when
   * the repeated-failure log is configured and records this failure below the limit.
   * shutdown('operational') itself still checks every stop before and after the drain
   * and falls back to the stop path on any stop or error, so an existing stop always
   * wins. Nothing here clears a stop record.
   */
  async function modeForLoopError(error: unknown): Promise<'stop' | 'operational'> {
    const cls = classifyDatabaseError(error);
    let mode: 'stop' | 'operational' = 'stop';
    let note = '';
    if (cls.transient && options.transientFailures) {
      let count: number | null = null;
      try {
        count = await options.transientFailures.record(options.now());
      } catch {
        count = null;
      }
      if (count === null) {
        note = ' transient_count=unrecorded';
      } else if (count >= TRANSIENT_FAILURE_LIMIT) {
        note = ' transient_count=' + count + ' repeated=latched';
      } else {
        note = ' transient_count=' + count;
        mode = 'operational';
      }
    }
    // Prisma keeps a server-closed connection unusable until $disconnect. The
    // operational path and the repeated-failure latch both need a fresh
    // connection: without it the 5th drop decides to stop and then cannot
    // write execution_org_stop.
    if (cls.transient) {
      try {
        await options.reconnectDatabase?.();
      } catch {
        // The stop check or latch write below then fails closed.
      }
      if (mode === 'operational' && (await stopPresent())) mode = 'stop';
    }
    console.error(
      'execution_host_error class=' +
        (cls.transient ? 'transient_db' : 'other') +
        ' code=' +
        cls.label +
        ' shutdown=' +
        mode +
        note,
    );
    return mode;
  }

  async function tick(): Promise<void> {
    tickCount += 1;
    const now = options.now();
    await queue.sweepLost(now);
    const latch = await readLatch();
    if (latch === 'set') await holdForExternalLatch(now);
    const controls = await queue.claimControls({
      organizationId: options.organizationId,
      workerId: options.workerId,
      limit: 20,
      nowMs: now,
      leaseMs: LEASE_MS,
    });
    for (const control of controls) {
      if (!launcher && (control.kind === 'approve' || control.kind === 'redirect')) {
        if (control.taskId) remember(control.taskId, 'legacy-execution-retired');
        await queue.finish(control.id, options.workerId, 'refused');
        continue;
      }
      await applyControl(control, now);
      await queue.finish(control.id, options.workerId, 'finished');
    }
    await expireApprovals(now);
    const beforeRelease = await readLatch();
    if (beforeRelease === 'set') await holdForExternalLatch(now);
    if (beforeRelease !== 'clear') halted = true;
    if (coordinator.liveness().some((row) => row.gracefulStopAtMs !== null)) halted = true;
    await requireFirewall();
    const suspended = await readSuspension();
    if (!halted && !suspended) await claimTasks(now);
    await options.beforeStep?.();
    const releaseGate = beforeRelease === 'clear' ? await readLatch() : beforeRelease;
    if (releaseGate === 'set') await holdForExternalLatch(now);
    if (releaseGate === 'clear') await coordinator.step(now);
    trackApprovals(now);
    if (!halted && !suspended) launchAssigned();
    abortTerminalInFlight();
    dropCompletedLaunchFailure();
    await syncUsage();
    await finishTerminal();
    releaseWake();
    await heartbeat(now);
    await options.afterTick?.();
  }

  function signature(): string {
    return coordinator
      .tasks()
      .map((task) => `${task.id}:${task.status}:${task.cursor}:${task.stopReason ?? ''}`)
      .join('|');
  }

  return {
    tick,
    ticks: () => tickCount,
    shutdown,
    async serve(input) {
      const pollMs = input.pollMs ?? readPollMs();
      shutdownSignal = input.signal;
      let polls = 0;
      try {
        while (!input.signal.aborted) {
          await tick();
          polls += 1;
          if (input.maxPolls !== undefined && polls >= input.maxPolls) return;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, pollMs);
            const stop = () => {
              clearTimeout(timer);
              resolve();
            };
            if (input.signal.aborted) stop();
            else input.signal.addEventListener('abort', stop, { once: true });
          });
        }
      } catch (error) {
        const mode = await modeForLoopError(error);
        try {
          await shutdown(options.now(), mode);
        } catch {
          // The firewall failure is the error to surface.
        }
        throw error;
      }
      // Only the host signal ends the loop here; errors took the stop path above.
      await shutdown(options.now(), 'operational');
    },
    async runUntilIdle(maxTicks = 1000) {
      for (let index = 0; index < maxTicks; index += 1) {
        const before = signature();
        await tick();
        if (signature() === before) return;
      }
    },
    async reconcile(taskId, callSequence, observed) {
      const before = coordinator.dispatches().length;
      const result = coordinator.reconcile(taskId, callSequence, observed);
      await syncUsage();
      if (coordinator.dispatches().length !== before) throw new Error('reconcile_dispatched');
      await options.afterTick?.();
      return result;
    },
    report() {
      return {
        durable: options.durable === true,
        slots: coordinator.slotCount,
        launches,
        usage: usage.entries(),
        redirects,
        reasons: Object.fromEntries(reasons),
        tasks: coordinator.tasks(),
        dispatches: coordinator.dispatches(),
        halted,
        graceful,
        stopWriteError,
        step6,
      };
    },
  };
}
