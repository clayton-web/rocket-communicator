import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import {
  ACTION_BACKSTOP,
  ACTIVE_EXECUTION_BACKSTOP_MS,
  blankSignals,
  createExecutionCoordinator,
  LIVENESS_STALE_MS,
  maxReservationNano,
  SPEND_LIMITS_OFF,
  type ProgressSignals,
  type ScriptedTurn,
} from '@aicaa/rocket-core';
import { describe, expect, it, vi } from 'vitest';

import { parseArgs } from '../src/args.js';

import { createWakeLock } from '../src/caffeinate.js';
import { assertNoCredentialArgs, databaseUrlFromEnv, takeDatabaseUrl } from '../src/env.js';
import { createSlotLauncher } from './fixture-launcher.js';
import { deriveOperationKey, intendedOperationKey } from '../src/operation-key.js';
import { CLAIM_TASKS_SQL, createMemoryQueue, type TaskQueue } from '../src/queue.js';
import { STEP6_READONLY_CAPABILITY } from '../src/live-planner.js';
import {
  conversationReservedInputTokens,
  conversationReservedOutputTokens,
  conversationSynthesisReservedInputTokens,
  payloadFromObjective,
} from '../src/conversation.js';
import { defaultStep6Spend } from '../src/step6-spend.js';
import {
  APPROVAL_WINDOW_MS,
  POLL_MS,
  createExecutionHost,
  readPollMs,
  type ApprovalVerifier,
} from '../src/worker.js';

const MINUTE = 60_000;

function digest(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

function signals(patch: Partial<ProgressSignals> = {}): ProgressSignals {
  return { ...blankSignals(), url: 'https://example.test/form', domText: 'ready', ...patch };
}

function turn(name: string, extra: Partial<ScriptedTurn> = {}): ScriptedTurn {
  return {
    action: { type: 'click', target: `#${name}`, arguments: '' },
    signals: signals(),
    ...extra,
  };
}

function harness(now: () => number, slots: 1 | 2 | 3 = 2, approvals?: ApprovalVerifier) {
  const root = mkdtempSync(path.join(tmpdir(), 'rocket-host-'));
  const queue = createMemoryQueue();
  const launcher = createSlotLauncher({ root });
  const wake = createWakeLock({ platform: 'linux' });
  const coordinator = createExecutionCoordinator({
    slots,
    root,
    limits: SPEND_LIMITS_OFF,
    workerId: 'host-1',
  });
  const host = createExecutionHost({
    guestFirewall: async () => 'present',
    coordinator,
    queue,
    organizationId: 'org_test',
    workerId: 'host-1',
    launcher,
    wake,
    now,
    approvals,
  });
  return { root, queue, launcher, coordinator, host };
}

async function enqueue(
  queue: TaskQueue,
  input: {
    taskId: string;
    turns: readonly ScriptedTurn[];
    baseline?: ProgressSignals;
    operationKey?: string;
    payloadDigest?: string;
    method?: string;
    targetUrl?: string;
    recipient?: string;
    threadRef?: string;
    nowMs?: number;
  },
): Promise<void> {
  await queue.enqueue({
    id: `q-${input.taskId}`,
    organizationId: 'org_test',
    taskId: input.taskId,
    capabilityId: 'C1',
    turns: input.turns,
    baseline: input.baseline ?? null,
    operationKey: input.operationKey ?? null,
    payloadDigest: input.payloadDigest ?? null,
    method: input.method ?? null,
    targetUrl: input.targetUrl ?? null,
    recipient: input.recipient ?? null,
    threadRef: input.threadRef ?? null,
    nowMs: input.nowMs ?? 0,
  });
}

describe('execution host worker', () => {
  it('runs two tasks at once, each with its own profile and uid block', async () => {
    let now = 0;
    const { host, launcher, queue } = harness(() => now);
    await enqueue(queue, { taskId: 'first', turns: [turn('a'), turn('b')] });
    await enqueue(queue, { taskId: 'second', turns: [turn('c'), turn('d')] });
    await host.tick();
    const report = host.report();
    expect(report.tasks.map((task) => task.status).sort()).toEqual(['running', 'running']);
    expect(launcher.calls).toHaveLength(2);
    const [left, right] = launcher.calls;
    expect(left?.profileDir).not.toBe(right?.profileDir);
    expect(left?.runDir).not.toBe(right?.runDir);
    expect(left?.uidCount).toBe(16);
    expect(right?.uidCount).toBe(16);
    expect(Math.abs((left?.uidStart ?? 0) - (right?.uidStart ?? 0))).toBe(16);
    expect(new Set(launcher.calls.map((call) => call.slotIndex))).toEqual(new Set([0, 1]));
  });

  it('stops at the 150-action backstop and lets the other slot finish', async () => {
    const { host, queue } = harness(() => 0);
    await enqueue(queue, {
      taskId: 'long',
      turns: Array.from({ length: ACTION_BACKSTOP + 1 }, (_, index) =>
        turn(`n${index}`, {
          signals: signals({ url: `https://example.test/step-${index}`, domText: `step ${index}` }),
        }),
      ),
    });
    await enqueue(queue, { taskId: 'short', turns: [turn('s')] });
    await host.runUntilIdle();
    const report = host.report();
    expect(report.tasks.find((task) => task.id === 'long')).toMatchObject({
      status: 'failed',
      stopReason: 'action_backstop',
      actions: ACTION_BACKSTOP,
    });
    expect(report.tasks.find((task) => task.id === 'short')?.status).toBe('completed');
    expect(ACTIVE_EXECUTION_BACKSTOP_MS).toBe(30 * MINUTE);
  });

  it('stops after 30 minutes of active execution and does not count the approval wait', async () => {
    let now = 1_000;
    const { host, queue } = harness(() => now, 2, {
      claim: async ({ approvalId }, commit) => {
        if (approvalId !== 'cap-slow') return { ok: false, reason: 'approval_unverified' };
        return commit() ? { ok: true } : { ok: false, reason: 'approval_unverified' };
      },
    });
    await enqueue(queue, {
      taskId: 'slow',
      turns: [
        turn('a', { activeMs: 29 * MINUTE }),
        { action: null, signals: signals(), approval: true },
        turn('b', { activeMs: 2 * MINUTE }),
      ],
    });
    await enqueue(queue, { taskId: 'peer', turns: [turn('p', { activeMs: 1 })] });
    await host.tick();
    await host.tick();
    expect(host.report().tasks.find((task) => task.id === 'slow')?.status).toBe(
      'awaiting_approval',
    );
    now = 2_000;
    await queue.enqueueControl({
      id: 'ctrl-approve',
      organizationId: 'org_test',
      kind: 'approve',
      taskId: 'slow',
      approvalId: 'cap-slow',
      nowMs: now,
    });
    await host.tick();
    expect(host.report().tasks.find((task) => task.id === 'slow')).toMatchObject({
      status: 'failed',
      stopReason: 'active_duration',
      excludedApprovalMs: 1_000,
    });
    expect(host.report().tasks.find((task) => task.id === 'peer')?.status).toBe('completed');
  });

  it('expires the 120 second approval window before the consequential step', async () => {
    let now = 0;
    const { host, queue } = harness(() => now, 1);
    await enqueue(queue, {
      taskId: 'needs-approval',
      operationKey: digest('ignored-hex'),
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/submit',
      payloadDigest: digest('body-a'),
      turns: [
        { action: null, signals: signals(), approval: true },
        turn('send', {
          consequential: { key: digest('not-the-key') },
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    await host.tick();
    expect(host.report().tasks[0]?.status).toBe('awaiting_approval');
    expect(host.report().dispatches).toEqual([]);
    now = APPROVAL_WINDOW_MS + 1;
    await host.tick();
    expect(host.report().reasons['needs-approval']).toBe('approval_window');
    expect(host.report().tasks[0]?.status).toBe('cancelled');
    expect(host.report().dispatches).toEqual([]);
    expect(APPROVAL_WINDOW_MS).toBe(120_000);
  });

  it('an external stop latch cancels an in-flight task before approval can release it', async () => {
    let latched = false;
    let now = 0;
    let stopped = false;
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-ext-latch-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: {
        launch: async () => ({ ok: true, effects: 0 }),
        stop() {
          stopped = true;
        },
      },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => now,
      approvals: {
        claim: async ({ approvalId }, commit) => {
          if (approvalId !== 'cap-ext') return { ok: false, reason: 'approval_unverified' };
          return commit() ? { ok: true } : { ok: false, reason: 'approval_unverified' };
        },
      },
      orgStop: {
        isSet: async () => latched,
        set: async () => {
          latched = true;
        },
      },
    });
    await enqueue(queue, {
      taskId: 'waiting',
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/submit',
      turns: [
        { action: null, signals: signals(), approval: true },
        turn('send', {
          consequential: { key: digest('not-the-key') },
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    await host.tick();
    expect(host.report().tasks[0]?.status).toBe('awaiting_approval');
    expect(host.report().dispatches).toEqual([]);
    latched = true;
    now = 7_000;
    await queue.enqueueControl({
      id: 'ctrl-approve',
      organizationId: 'org_test',
      kind: 'approve',
      taskId: 'waiting',
      approvalId: 'cap-ext',
      nowMs: now,
    });
    await host.tick();
    expect(host.report().dispatches).toEqual([]);
    expect(stopped).toBe(true);
    expect(host.report().tasks[0]).toMatchObject({
      status: 'cancelled',
      stopReason: 'stop_everything',
    });
  });

  it('does not release an approval when the stop latch cannot be read', async () => {
    let now = 0;
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-latch-read-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: { launch: async () => ({ ok: true, effects: 0 }) },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => now,
      approvals: {
        claim: async ({ approvalId }, commit) => {
          if (approvalId !== 'cap-ext') return { ok: false, reason: 'approval_unverified' };
          return commit() ? { ok: true } : { ok: false, reason: 'approval_unverified' };
        },
      },
      orgStop: {
        isSet: async () => {
          if (now > 0) throw new Error('latch unreadable');
          return false;
        },
        set: async () => undefined,
      },
    });
    await enqueue(queue, {
      taskId: 'waiting',
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/submit',
      turns: [
        { action: null, signals: signals(), approval: true },
        turn('send', {
          consequential: { key: digest('not-the-key') },
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, source: 'provider' },
        }),
      ],
    });
    await host.tick();
    expect(host.report().tasks[0]?.status).toBe('awaiting_approval');
    now = 7_000;
    await queue.enqueueControl({
      id: 'ctrl-approve',
      organizationId: 'org_test',
      kind: 'approve',
      taskId: 'waiting',
      approvalId: 'cap-ext',
      nowMs: now,
    });
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      await host.tick();
    } finally {
      console.error = original;
    }
    expect(logged.some((line) => line.includes('latch unreadable'))).toBe(true);
    expect(host.report().dispatches).toEqual([]);
    expect(host.report().tasks[0]?.status).toBe('awaiting_approval');
  });

  it('does not treat a stated sub-goal change as progress', async () => {
    const stable = signals();
    const { host, queue } = harness(() => 0, 1);
    const kinds = ['click', 'type', 'scroll', 'key', 'navigate', 'click', 'type', 'scroll'];
    await enqueue(queue, {
      taskId: 'drift',
      baseline: stable,
      turns: kinds.map((type, index) => ({
        action: { type, target: '#region', arguments: String(index) },
        signals: { ...stable, statedSubGoal: `subgoal-${index}` },
      })),
    });
    await host.runUntilIdle();
    expect(host.report().tasks[0]).toMatchObject({
      status: 'failed',
      stopReason: 'no_progress_steps',
    });

    const moving = harness(() => 0, 1);
    await enqueue(moving.queue, {
      taskId: 'moved',
      turns: [turn('go', { signals: signals({ url: 'https://example.test/next' }) })],
    });
    await moving.host.runUntilIdle();
    expect(moving.host.report().tasks[0]).toMatchObject({ status: 'completed', stopReason: null });
  });

  it('blocks a duplicate of an unresolved operation across slots and a manual resubmit', async () => {
    let now = 0;
    const { host, queue } = harness(() => now);
    const target = 'https://example.test/reply';
    const operationKey = deriveOperationKey({
      method: 'POST',
      target,
      recipient: 'form-1',
      thread: 'thr-1',
    });
    const fields = {
      method: 'POST',
      targetUrl: target,
      recipient: 'form-1',
      threadRef: 'thr-1',
    };
    const usage = {
      inputTokens: 8,
      cachedInputTokens: 0,
      outputTokens: 2,
      source: 'provider' as const,
    };
    await enqueue(queue, {
      taskId: 'holder',
      ...fields,
      operationKey: digest('payload-a'),
      payloadDigest: digest('payload-a'),
      turns: [
        turn('hold', {
          action: null,
          holdOutstanding: true,
          usage,
          consequential: { key: digest('payload-a') },
        }),
      ],
    });
    await enqueue(queue, {
      taskId: 'peer',
      ...fields,
      operationKey: digest('payload-b'),
      payloadDigest: digest('payload-b'),
      turns: [turn('peer', { consequential: { key: digest('payload-b') } })],
    });
    await host.tick();
    expect(host.report().dispatches).toEqual([{ taskId: 'holder', key: operationKey }]);
    expect(host.report().tasks.find((task) => task.id === 'peer')?.cursor).toBe(0);
    await enqueue(queue, {
      taskId: 'manual',
      ...fields,
      operationKey: digest('payload-c'),
      payloadDigest: digest('payload-c'),
      turns: [turn('manual', { consequential: { key: digest('payload-c') } })],
      nowMs: 1,
    });
    await queue.enqueueControl({
      id: 'ctrl-kill',
      organizationId: 'org_test',
      kind: 'kill',
      nowMs: 1,
    });
    now = 1;
    await host.tick();
    expect(host.report().dispatches).toEqual([{ taskId: 'holder', key: operationKey }]);
    expect(host.report().tasks.find((task) => task.id === 'holder')).toMatchObject({
      status: 'interrupted',
      stopReason: 'killed',
    });
    expect(host.report().tasks.find((task) => task.id === 'peer')?.stopReason).toBe('killed');
    expect(host.report().tasks.find((task) => task.id === 'manual')?.stopReason).toBe(
      'uncertain_open',
    );
    const row = host.report().usage.find((entry) => entry.taskId === 'holder');
    expect(row?.state).toBe('uncertain');
    expect(row && Number.isFinite(row.costNano) && row.costNano >= 0).toBe(true);
    const reconciled = await host.reconcile('holder', 1, usage);
    expect(reconciled).toEqual({ ok: true });
    expect(host.report().dispatches).toHaveLength(1);
    expect(host.report().usage.find((entry) => entry.taskId === 'holder')?.state).toBe('settled');
  });

  it('honours cancel and a same-operation redirect, and refuses a redirect to another target', async () => {
    let now = 0;
    const { host, queue } = harness(() => now);
    const url = 'https://10.88.1.1:8443/submit';
    const operationKey = intendedOperationKey('POST', url);
    const usage = {
      inputTokens: 4,
      cachedInputTokens: 0,
      outputTokens: 1,
      source: 'provider' as const,
    };
    await enqueue(queue, {
      taskId: 'live',
      operationKey: digest('not-the-key'),
      method: 'POST',
      targetUrl: url,
      payloadDigest: digest('body-1'),
      turns: [
        turn('live', {
          action: null,
          holdOutstanding: true,
          usage,
          consequential: { key: 'ignored-digest' },
        }),
        { action: null, signals: signals(), holdOutstanding: true },
        { action: null, signals: signals(), holdOutstanding: true },
      ],
    });
    await enqueue(queue, {
      taskId: 'other',
      turns: [turn('o1'), turn('o2'), turn('o3'), turn('o4')],
    });
    await host.tick();
    await queue.enqueueControl({
      id: 'ctrl-redirect',
      organizationId: 'org_test',
      kind: 'redirect',
      taskId: 'live',
      redirectStatus: 302,
      redirectMethod: 'POST',
      redirectUrl: `${url}?x=1`,
      redirectDigest: digest('body-2'),
      nowMs: 1,
    });
    now = 1;
    await host.tick();
    expect(host.report().redirects).toEqual([
      { taskId: 'live', operationKey, digest: digest('body-2') },
    ]);
    expect(host.report().dispatches).toEqual([{ taskId: 'live', key: operationKey }]);
    await queue.enqueueControl({
      id: 'ctrl-away',
      organizationId: 'org_test',
      kind: 'redirect',
      taskId: 'live',
      redirectStatus: 302,
      redirectMethod: 'POST',
      redirectUrl: 'https://10.88.1.1:8443/other',
      redirectDigest: digest('body-3'),
      nowMs: 2,
    });
    now = 2;
    await host.tick();
    expect(host.report().reasons.live).toBe('redirect_refused');
    expect(host.report().dispatches).toHaveLength(1);
    expect(host.report().tasks.find((task) => task.id === 'other')?.status).toBe('running');
    await queue.enqueueControl({
      id: 'ctrl-cancel',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'other',
      nowMs: 3,
    });
    now = 3;
    await host.tick();
    expect(host.report().tasks.find((task) => task.id === 'other')?.status).toBe('cancelled');
  });

  it('cancels a task that has not been claimed and does not launch it', async () => {
    let now = 0;
    const { host, queue, launcher } = harness(() => now, 1);
    await enqueue(queue, {
      taskId: 'holder',
      turns: [turn('hold', { action: null, holdOutstanding: true })],
    });
    await host.tick();
    await enqueue(queue, {
      taskId: 'waiter',
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/waiter',
      turns: [turn('wait', { consequential: { key: digest('waiter') } })],
      nowMs: 1,
    });
    now = 1;
    await host.tick();
    expect(await queue.getByTaskId('org_test', 'waiter')).toMatchObject({ status: 'queued' });
    await enqueue(queue, {
      taskId: 'early',
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/early',
      turns: [turn('early', { consequential: { key: digest('early') } })],
      nowMs: 2,
    });
    await queue.enqueueControl({
      id: 'ctrl-waiter',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'waiter',
      nowMs: 2,
    });
    await queue.enqueueControl({
      id: 'ctrl-early',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'early',
      nowMs: 2,
    });
    now = 2;
    await host.tick();
    expect(host.report().reasons.waiter).toBe('cancelled');
    expect(host.report().reasons.early).toBe('cancelled');
    expect(await queue.getByTaskId('org_test', 'waiter')).toMatchObject({ status: 'cancelled' });
    expect(await queue.getByTaskId('org_test', 'early')).toMatchObject({ status: 'cancelled' });
    expect(launcher.calls.map((call) => call.taskId)).toEqual(['holder']);
    await queue.enqueueControl({
      id: 'ctrl-holder',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'holder',
      nowMs: 3,
    });
    now = 3;
    await host.tick();
    expect(host.report().tasks.find((task) => task.id === 'waiter')).toBeUndefined();
    expect(host.report().tasks.find((task) => task.id === 'early')).toBeUndefined();
    expect(launcher.calls.map((call) => call.taskId)).toEqual(['holder']);
    expect(host.report().dispatches.map((note) => note.taskId)).not.toContain('waiter');
    expect(host.report().dispatches.map((note) => note.taskId)).not.toContain('early');
  });

  it('reports not_found or already_running when a cancel changes no queued row', async () => {
    const { host, queue } = harness(() => 0, 1);
    await enqueue(queue, { taskId: 'busy', turns: [turn('a'), turn('b')] });
    const claimed = await queue.claim({
      organizationId: 'org_test',
      workerId: 'other',
      limit: 1,
      nowMs: 0,
      leaseMs: 60_000,
    });
    expect(claimed[0]?.id).toBe('q-busy');
    await queue.markRunning('q-busy', 'other', 0, 60_000);
    await queue.enqueueControl({
      id: 'ctrl-missing',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'absent',
      nowMs: 0,
    });
    await queue.enqueueControl({
      id: 'ctrl-busy',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'busy',
      nowMs: 0,
    });
    await host.tick();
    expect(host.report().reasons.absent).toBe('not_found');
    expect(host.report().reasons.busy).toBe('already_running');
    expect(await queue.getByTaskId('org_test', 'busy')).toMatchObject({ status: 'running' });
    expect(host.report().launches).toEqual([]);
  });

  it('cancels a leased task that never started, including after its lease expires', async () => {
    const { host, queue, launcher } = harness(() => 5_000);
    await enqueue(queue, {
      taskId: 'expired',
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/expired',
      turns: [turn('expired', { consequential: { key: digest('expired') } })],
    });
    await enqueue(queue, {
      taskId: 'held',
      method: 'POST',
      targetUrl: 'https://10.88.1.1:8443/held',
      turns: [turn('held', { consequential: { key: digest('held') } })],
      nowMs: 1,
    });
    await queue.claim({
      organizationId: 'org_test',
      workerId: 'crashed',
      limit: 1,
      nowMs: 0,
      leaseMs: 1_000,
    });
    await queue.claim({
      organizationId: 'org_test',
      workerId: 'still-up',
      limit: 1,
      nowMs: 0,
      leaseMs: 60_000,
    });
    expect(await queue.getByTaskId('org_test', 'expired')).toMatchObject({ status: 'leased' });
    expect(await queue.getByTaskId('org_test', 'held')).toMatchObject({ status: 'leased' });
    await queue.enqueueControl({
      id: 'ctrl-expired',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'expired',
      nowMs: 5_000,
    });
    await queue.enqueueControl({
      id: 'ctrl-held',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'held',
      nowMs: 5_000,
    });
    await host.tick();
    expect(host.report().reasons.expired).toBe('cancelled');
    expect(host.report().reasons.held).toBe('cancelled');
    expect(await queue.getByTaskId('org_test', 'expired')).toMatchObject({ status: 'cancelled' });
    expect(await queue.getByTaskId('org_test', 'held')).toMatchObject({ status: 'cancelled' });
    expect(launcher.calls).toEqual([]);
    expect(host.report().dispatches).toEqual([]);
    const again = await queue.claim({
      organizationId: 'org_test',
      workerId: 'next',
      limit: 2,
      nowMs: 6_000,
      leaseMs: 1_000,
    });
    expect(again).toEqual([]);
  });

  it('stops on stop_everything and kill when the latch write fails', async () => {
    for (const kind of ['stop_everything', 'kill'] as const) {
      let now = 0;
      let stopped = false;
      const root = mkdtempSync(path.join(tmpdir(), 'rocket-latch-fail-'));
      const queue = createMemoryQueue();
      const logged: string[] = [];
      const host = createExecutionHost({
        guestFirewall: async () => 'present',
        coordinator: createExecutionCoordinator({
          slots: 1,
          root,
          limits: SPEND_LIMITS_OFF,
          workerId: 'host-1',
        }),
        queue,
        organizationId: 'org_test',
        workerId: 'host-1',
        launcher: {
          launch: async () => ({ ok: true, effects: 0 }),
          stop() {
            stopped = true;
          },
        },
        wake: createWakeLock({ platform: 'linux' }),
        now: () => now,
        orgStop: {
          isSet: async () => false,
          set: async () => {
            throw new Error('latch down');
          },
        },
      });
      await enqueue(queue, { taskId: 'live', turns: [turn('a'), turn('b')] });
      await host.tick();
      expect(host.report().tasks[0]?.status).toBe('running');
      await queue.enqueueControl({
        id: `ctrl-${kind}`,
        organizationId: 'org_test',
        kind,
        nowMs: 1,
      });
      now = 1;
      const original = console.error;
      console.error = (...args: unknown[]) => {
        logged.push(args.map((arg) => String(arg)).join(' '));
      };
      try {
        await host.tick();
      } finally {
        console.error = original;
      }
      expect(stopped).toBe(true);
      expect(host.report().stopWriteError).toBe('latch down');
      expect(logged.some((line) => line.includes('latch down'))).toBe(true);
      expect(host.report().halted).toBe(true);
      if (kind === 'stop_everything') {
        expect(host.report().tasks[0]).toMatchObject({
          status: 'cancelled',
          stopReason: 'stop_everything',
        });
      } else {
        expect(host.report().tasks[0]).toMatchObject({
          status: 'interrupted',
          stopReason: 'killed',
        });
      }
      await enqueue(queue, { taskId: 'later', turns: [turn('z')], nowMs: 2 });
      now = 2;
      await host.tick();
      expect(host.report().launches.map((launch) => launch.taskId)).not.toContain('later');
      expect(await queue.getByTaskId('org_test', 'later')).toMatchObject({ status: 'queued' });
    }
  });

  it('leaves a queued task alone when a step arrives after a graceful stop', async () => {
    let now = 0;
    const { host, queue } = harness(() => now, 1);
    await enqueue(queue, { taskId: 'running', turns: [turn('a'), turn('b')] });
    await host.tick();
    await queue.enqueueControl({
      id: 'ctrl-stop',
      organizationId: 'org_test',
      kind: 'stop_everything',
      nowMs: 1,
    });
    await enqueue(queue, { taskId: 'later', turns: [turn('z')], nowMs: 1 });
    now = LIVENESS_STALE_MS + 5_000;
    await host.tick();
    expect(host.report().graceful).toBe(true);
    expect(host.report().halted).toBe(true);
    expect(host.report().tasks.find((task) => task.id === 'running')).toMatchObject({
      status: 'cancelled',
      stopReason: 'stop_everything',
    });
    expect(host.report().tasks.find((task) => task.id === 'later')).toBeUndefined();
    expect(await queue.getByTaskId('org_test', 'later')).toMatchObject({ status: 'queued' });
    expect(host.report().tasks.find((task) => task.id === 'running')?.stopReason).not.toBe(
      'host_lost',
    );
  });

  it('interrupts a lost host and does not hand the running task to another worker', async () => {
    let now = 0;
    const { host, queue } = harness(() => now, 1);
    await enqueue(queue, { taskId: 'job', turns: [turn('a'), turn('b')] });
    await host.tick();
    expect(host.report().tasks[0]?.status).toBe('running');
    now = LIVENESS_STALE_MS + 1;
    await host.tick();
    expect(host.report().tasks[0]).toMatchObject({
      status: 'interrupted',
      stopReason: 'host_lost',
    });
    expect(await queue.getByTaskId('org_test', 'job')).toMatchObject({ status: 'interrupted' });
    const stolen = await queue.claim({
      organizationId: 'org_test',
      workerId: 'host-2',
      limit: 1,
      nowMs: now,
      leaseMs: LIVENESS_STALE_MS,
    });
    expect(stolen).toEqual([]);
  });

  it('records a finite usage row for a completed call', async () => {
    const { host, queue } = harness(() => 0, 1);
    await enqueue(queue, {
      taskId: 'priced',
      turns: [
        turn('p', {
          usage: { inputTokens: 20, cachedInputTokens: 4, outputTokens: 6, source: 'provider' },
        }),
      ],
    });
    await host.runUntilIdle();
    const row = host.report().usage.find((entry) => entry.taskId === 'priced');
    expect(row?.state).toBe('settled');
    expect(row && Number.isFinite(row.costNano) && row.costNano > 0).toBe(true);
  });
});

describe('guest firewall first-failure suspension', () => {
  it('lets an in-flight task continue but claims and launches nothing new until the flag clears', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-host-'));
    const queue = createMemoryQueue();
    const base = createSlotLauncher({ root });
    const pauses: boolean[] = [];
    let suspended = false;
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      claimsSuspended: () => suspended,
      coordinator: createExecutionCoordinator({
        slots: 2,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: {
        ...base,
        pauseForwards: (paused: boolean) => {
          pauses.push(paused);
        },
      },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 0,
    });
    await enqueue(queue, { taskId: 'first', turns: [turn('a'), turn('b'), turn('c'), turn('d')] });
    await host.tick();
    expect(base.calls.map((call) => call.taskId)).toEqual(['first']);
    const stepsBefore = host.report().tasks.find((task) => task.id === 'first');
    suspended = true;
    await enqueue(queue, { taskId: 'second', turns: [turn('e'), turn('f')] });
    await host.tick();
    await host.tick();
    const during = host.report();
    expect(during.halted).toBe(false);
    expect(during.tasks.map((task) => task.id)).toEqual(['first']);
    expect(during.tasks[0]).not.toEqual(stepsBefore);
    expect(base.calls).toHaveLength(1);
    expect(pauses).toContain(true);
    suspended = false;
    await host.tick();
    expect(pauses.at(-1)).toBe(false);
    expect(host.report().tasks.map((task) => task.id)).toContain('second');
    expect(base.calls.map((call) => call.taskId)).toContain('second');
  });
});

describe('queue claim', () => {
  it('gives concurrent claimers different rows and reclaims only an unstarted lease', async () => {
    expect(CLAIM_TASKS_SQL).toContain('FOR UPDATE SKIP LOCKED');
    const queue = createMemoryQueue();
    await enqueue(queue, { taskId: 't1', turns: [turn('a')] });
    await enqueue(queue, { taskId: 't2', turns: [turn('b')] });
    const [first, second] = await Promise.all([
      queue.claim({
        organizationId: 'org_test',
        workerId: 'w1',
        limit: 1,
        nowMs: 0,
        leaseMs: 1_000,
      }),
      queue.claim({
        organizationId: 'org_test',
        workerId: 'w2',
        limit: 1,
        nowMs: 0,
        leaseMs: 1_000,
      }),
    ]);
    expect(new Set([first[0]?.taskId, second[0]?.taskId])).toEqual(new Set(['t1', 't2']));
    const expired = createMemoryQueue();
    await enqueue(expired, { taskId: 'leased', turns: [turn('c')] });
    const held = await expired.claim({
      organizationId: 'org_test',
      workerId: 'w1',
      limit: 1,
      nowMs: 0,
      leaseMs: 1_000,
    });
    const taken = await expired.claim({
      organizationId: 'org_test',
      workerId: 'w2',
      limit: 1,
      nowMs: 1_001,
      leaseMs: 1_000,
    });
    expect(taken[0]?.id).toBe(held[0]?.id);
    expect(taken[0]?.taskId).toBe('leased');
  });
});

describe('wake lock and arguments', () => {
  it('holds caffeinate on macOS only while tasks are active', () => {
    const started: string[] = [];
    const stopped: string[] = [];
    const seen: Readonly<Record<string, string>>[] = [];
    const saved = process.env.ROCKET_EXECUTION_DATABASE_URL;
    process.env.ROCKET_EXECUTION_DATABASE_URL = 'postgresql://user:s3cret@127.0.0.1/rocket';
    const wake = createWakeLock({
      platform: 'darwin',
      spawnProcess: (command, args, env) => {
        started.push(`${command} ${args.join(' ')}`);
        seen.push(env);
        return { kill: () => stopped.push(command) };
      },
    });
    wake.acquire('a');
    expect(Object.keys(seen[0] ?? {})).toEqual(['PATH']);
    expect(JSON.stringify(seen[0])).not.toContain('s3cret');
    if (saved === undefined) delete process.env.ROCKET_EXECUTION_DATABASE_URL;
    else process.env.ROCKET_EXECUTION_DATABASE_URL = saved;
    wake.acquire('b');
    expect(started).toEqual(['caffeinate -i']);
    wake.release('a');
    expect(stopped).toEqual([]);
    wake.release('b');
    expect(stopped).toEqual(['caffeinate']);
    const linux = createWakeLock({
      platform: 'linux',
      spawnProcess: () => {
        throw new Error('spawned');
      },
    });
    linux.acquire('a');
    expect(linux.active()).toEqual(['a']);
    linux.release('a');
  });

  it('reads the database URL from an env var name and refuses credentials on argv', () => {
    const name = 'ROCKET_EXECUTION_DATABASE_URL';
    const url = databaseUrlFromEnv({ [name]: 'postgresql://user:s3cret@127.0.0.1/rocket' }, name);
    expect(url.startsWith('postgresql://')).toBe(true);
    expect(() => databaseUrlFromEnv({}, name)).toThrow('database_url_missing');
    try {
      assertNoCredentialArgs(['--live', 'postgresql://user:s3cret@127.0.0.1/rocket']);
    } catch (error) {
      expect(error).toMatchObject({ message: 'credentials_on_argv' });
      expect(error instanceof Error && error.message.includes('s3cret')).toBe(false);
    }
    expect(() => parseArgs(['--fixture'])).toThrow('execution_host_failed');
    expect(() => parseArgs([])).toThrow('live_mode_required');
    expect(() => parseArgs(['--slots', '9'])).toThrow('slot_count');
    expect(() => parseArgs(['--live'])).toThrow('worker_id_required');
    expect(() => parseArgs(['--live', '--worker-id', 'host-a'])).toThrow(
      'organization_id_required',
    );
    expect(parseArgs(['--live', '--worker-id', 'host-a', '--org', 'org_live'])).toMatchObject({
      mode: 'live',
      workerId: 'host-a',
      organizationId: 'org_live',
    });
    const holder: NodeJS.ProcessEnv = { [name]: 'postgresql://user:s3cret@127.0.0.1/rocket' };
    expect(takeDatabaseUrl(holder, name).startsWith('postgresql://')).toBe(true);
    expect(holder[name]).toBeUndefined();
  });

  it('keys the intended operation without the payload or the method', () => {
    const base = 'https://10.88.1.1:8443/submit';
    const key = intendedOperationKey('POST', base);
    for (const url of [
      'https://10.88.1.1:8443/submit/',
      'https://10.88.1.1:8443//submit',
      'https://10.88.1.1:8443/%73ubmit',
      'https://10.88.1.1:8443/SUBMIT',
      'https://10.88.1.1:8443/submit?x=1',
      'https://10.88.1.1:8443/submit#section',
    ]) {
      expect(intendedOperationKey('GET', url)).toBe(key);
    }
    expect(intendedOperationKey('POST', 'https://10.88.1.1:8443/other')).not.toBe(key);
    const derived = deriveOperationKey({ method: 'POST', target: base });
    expect(derived).toBe(key);
    expect(deriveOperationKey({ method: 'GET', target: base })).toBe(derived);
    expect(
      deriveOperationKey({ method: 'POST', target: base, recipient: 'form-a', thread: 't1' }),
    ).not.toBe(derived);
    expect(
      deriveOperationKey({ method: 'POST', target: base, recipient: 'form-a', thread: 't1' }),
    ).not.toBe(
      deriveOperationKey({ method: 'POST', target: base, recipient: 'form-a', thread: 't2' }),
    );
    expect(deriveOperationKey({ actionKind: 'send', method: 'POST', target: base })).toBe(
      deriveOperationKey({ actionKind: 'browse', method: 'POST', target: base }),
    );
  });
});

describe('host loop', () => {
  it('keeps polling when idle until it is stopped', async () => {
    const { host } = harness(() => 0);
    await host.serve({ signal: new AbortController().signal, pollMs: 1, maxPolls: 3 });
    expect(host.ticks()).toBe(3);
    const stopping = new AbortController();
    const { host: live, queue } = harness(() => 5);
    await enqueue(queue, { taskId: 'job', turns: [turn('a'), turn('b')] });
    const running = live.serve({ signal: stopping.signal, pollMs: 20 });
    stopping.abort();
    await running;
    // SIGTERM with no stop present is an operational shutdown: work is cancelled, nothing latches.
    expect(live.report().graceful).toBe(false);
    expect(live.report().halted).toBe(false);
    const job = live.report().tasks.find((task) => task.id === 'job');
    expect(job?.status).toBe('cancelled');
    expect(job?.stopReason).toBe('shutdown');
  });

  it('heartbeats while a slot launch is still running', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-beat-'));
    const queue = createMemoryQueue();
    let beats = 0;
    const counting: TaskQueue = {
      ...queue,
      heartbeat: async (input) => {
        beats += 1;
        await queue.heartbeat(input);
      },
    };
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue: counting,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: {
        launch: () => gate.then(() => ({ ok: true, effects: 0 })),
      },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 0,
    });
    await enqueue(queue, { taskId: 'slow', turns: [turn('a'), turn('b')] });
    await host.tick();
    await host.tick();
    expect(beats).toBeGreaterThanOrEqual(2);
    expect(host.report().launches).toHaveLength(1);
    release();
    await gate;
  });

  it('lets a control share a task id and still rejects a second task row', async () => {
    const queue = createMemoryQueue();
    await enqueue(queue, { taskId: 'only', turns: [turn('a')] });
    await expect(
      queue.enqueue({
        id: 'q-only-again',
        organizationId: 'org_test',
        taskId: 'only',
        capabilityId: 'C1',
        turns: [turn('b')],
        nowMs: 1,
      }),
    ).rejects.toThrow('task id');
    await queue.enqueueControl({
      id: 'ctrl-cancel',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'only',
      nowMs: 0,
    });
    await queue.enqueueControl({
      id: 'ctrl-approve',
      organizationId: 'org_test',
      kind: 'approve',
      taskId: 'only',
      approvalId: 'missing',
      nowMs: 0,
    });
    await queue.enqueueControl({
      id: 'ctrl-redirect',
      organizationId: 'org_test',
      kind: 'redirect',
      taskId: 'only',
      redirectStatus: 302,
      redirectMethod: 'POST',
      redirectUrl: 'https://example.test/other',
      nowMs: 0,
    });
    await expect(
      queue.enqueue({
        id: 'ctrl-as-task',
        organizationId: 'org_test',
        taskId: 'ctrl-row',
        capabilityId: 'control',
        turns: [turn('no')],
        nowMs: 2,
      }),
    ).rejects.toThrow('control capability');
  });

  it('does not advance a step from an unsigned approve control', async () => {
    let now = 0;
    const { host, queue } = harness(() => now, 1);
    await enqueue(queue, {
      taskId: 'wait',
      turns: [{ action: null, signals: signals(), approval: true }, turn('next')],
    });
    await host.tick();
    expect(host.report().tasks[0]?.status).toBe('awaiting_approval');
    await queue.enqueueControl({
      id: 'ctrl-bare',
      organizationId: 'org_test',
      kind: 'approve',
      taskId: 'wait',
      nowMs: 1,
    });
    now = 1;
    await host.tick();
    expect(host.report().reasons.wait).toBe('approval_unverified');
    expect(host.report().tasks[0]?.status).toBe('awaiting_approval');
  });

  it('records a launch failure and shutdown waits for the slot before closing the queue row', async () => {
    let release: (result: { ok: boolean; effects: number }) => void = () => undefined;
    const gate = new Promise<{ ok: boolean; effects: number }>((resolve) => {
      release = resolve;
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-fail-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: { launch: () => gate },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 5,
    });
    await enqueue(queue, { taskId: 'slow', turns: [turn('a'), turn('b')] });
    await host.tick();
    release({ ok: false, effects: 0 });
    await gate;
    expect(host.report().reasons.slow).toBe('launch_failed');

    let open = true;
    let stoppedScenario = false;
    const held = new Promise<{ ok: boolean; effects: number }>((resolve) => {
      release = () => {
        open = false;
        resolve({ ok: true, effects: 0 });
      };
    });
    const secondQueue = createMemoryQueue();
    let beats = 0;
    const heartbeat = secondQueue.heartbeat.bind(secondQueue);
    secondQueue.heartbeat = (input) => {
      beats += 1;
      return heartbeat(input);
    };
    const closing = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-3',
      }),
      queue: secondQueue,
      organizationId: 'org_test',
      workerId: 'host-3',
      launcher: {
        launch: () => held,
        stop() {
          stoppedScenario = true;
        },
      },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 7,
    });
    await enqueue(secondQueue, { taskId: 'live', turns: [turn('a'), turn('b')] });
    await closing.tick();
    const beatsAtStop = beats;
    let closed = false;
    const stopping = closing.shutdown(8).then(() => {
      closed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(stoppedScenario).toBe(true);
    expect(open).toBe(true);
    expect(closed).toBe(false);
    expect(beats).toBeGreaterThan(beatsAtStop);
    expect(await secondQueue.getByTaskId('org_test', 'live')).toMatchObject({ status: 'running' });
    release({ ok: true, effects: 0 });
    await stopping;
    expect(closed).toBe(true);
    expect(await secondQueue.getByTaskId('org_test', 'live')).toMatchObject({
      status: 'cancelled',
    });
  });

  it('stops the scenario when the org stop write fails', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-stop-write-'));
    const queue = createMemoryQueue();
    let stopped = false;
    let release: (result: { ok: boolean; effects: number }) => void = () => undefined;
    const held = new Promise<{ ok: boolean; effects: number }>((resolve) => {
      release = resolve;
    });
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-stop',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-stop',
      launcher: {
        launch: () => held,
        stop() {
          stopped = true;
          release({ ok: false, effects: 0 });
        },
      },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      orgStop: {
        isSet: async () => false,
        set: async () => {
          throw new Error('latch down');
        },
      },
    });
    await enqueue(queue, { taskId: 'live', turns: [turn('a'), turn('b')] });
    await host.tick();
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      await host.shutdown(2);
    } finally {
      console.error = original;
    }
    expect(stopped).toBe(true);
    expect(host.report().stopWriteError).toBe('latch down');
    expect(logged.some((line) => line.includes('latch down'))).toBe(true);
    expect(await queue.getByTaskId('org_test', 'live')).toMatchObject({ status: 'cancelled' });
  });

  it('aborts a completed task scenario and does not relabel the outcome', async () => {
    let aborted = false;
    let release: (result: { ok: boolean; effects: number }) => void = () => undefined;
    const gate = new Promise<{ ok: boolean; effects: number }>((resolve) => {
      release = resolve;
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-completed-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: {
        launch: () => gate,
        abort() {
          aborted = true;
        },
      },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
    });
    await enqueue(queue, { taskId: 'done', turns: [turn('only')] });
    await host.tick();
    expect(host.report().tasks[0]).toMatchObject({ status: 'completed', stopReason: null });
    expect(aborted).toBe(true);
    release({ ok: false, effects: 0 });
    await gate;
    expect(host.report().reasons.done).toBeUndefined();
    expect(host.report().tasks[0]?.status).toBe('completed');
  });

  it('drops a launch_failed label once the task completes', async () => {
    let release: (result: { ok: boolean; effects: number }) => void = () => undefined;
    const gate = new Promise<{ ok: boolean; effects: number }>((resolve) => {
      release = resolve;
    });
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-relabel-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: { launch: () => gate },
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
    });
    await enqueue(queue, { taskId: 'done', turns: [turn('a'), turn('b')] });
    await host.tick();
    expect(host.report().tasks[0]?.status).toBe('running');
    release({ ok: false, effects: 0 });
    await gate;
    expect(host.report().reasons.done).toBe('launch_failed');
    await host.tick();
    expect(host.report().tasks[0]).toMatchObject({ status: 'completed', stopReason: null });
    expect(host.report().reasons.done).toBeUndefined();
  });

  it('keeps a step6 read-only answer off the launcher and refuses when the planner is absent', async () => {
    const { host, queue, launcher } = harness(() => 0);
    await queue.enqueue({
      id: 'q-info',
      organizationId: 'org_test',
      taskId: 'info',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'What is the population of Coquitlam?',
      nowMs: 0,
    });
    await host.tick();
    expect(launcher.calls).toHaveLength(0);
    expect(host.report().reasons.info).toBe('planner_disabled');
    expect(await queue.getByTaskId('org_test', 'info')).toMatchObject({ status: 'refused' });
  });

  it('records a step6 answer and does not call the planner while the org stop is set', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-'));
    const queue = createMemoryQueue();
    let calls = 0;
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      livePlanner: {
        answer: async () => {
          calls += 1;
          return { kind: 'answer', text: 'About 150,000.' };
        },
      },
    });
    await queue.enqueue({
      id: 'q-info',
      organizationId: 'org_test',
      taskId: 'info',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    expect(calls).toBe(1);
    expect(host.report().step6).toEqual([
      { taskId: 'info', outcome: { kind: 'answer', text: 'About 150,000.' } },
    ]);
    expect(host.report().launches).toHaveLength(0);
    expect(await queue.getByTaskId('org_test', 'info')).toMatchObject({ status: 'finished' });
  });

  it('a live host refuses retired tasks and controls and still answers conversation', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-retired-'));
    const queue = createMemoryQueue();
    const finish = vi.spyOn(queue, 'finish');
    const answer = vi.fn(async () => ({ kind: 'answer' as const, text: 'Still online.' }));
    const coordinator = createExecutionCoordinator({
      slots: 3,
      root,
      limits: SPEND_LIMITS_OFF,
      workerId: 'host-1',
    });
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator,
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      now: () => 1,
      livePlanner: { answer },
    });
    for (const task of [
      { taskId: 'legacy', capabilityId: 'C1' },
      { taskId: 'scenario', capabilityId: STEP6_READONLY_CAPABILITY, scenario: 'retired' },
      { taskId: 'valid', capabilityId: STEP6_READONLY_CAPABILITY, threadRef: 'population' },
    ]) {
      await queue.enqueue({
        id: 'q-' + task.taskId,
        organizationId: 'org_test',
        turns: [],
        nowMs: 0,
        ...task,
      });
    }
    for (const kind of ['approve', 'redirect'] as const) {
      await queue.enqueueControl({
        id: 'ctl-' + kind,
        organizationId: 'org_test',
        kind,
        taskId: 'legacy',
        nowMs: 0,
      });
    }
    await host.tick();
    expect(answer).toHaveBeenCalledTimes(1);
    for (const taskId of ['legacy', 'scenario']) {
      expect(await queue.getByTaskId('org_test', taskId)).toMatchObject({ status: 'refused' });
    }
    for (const kind of ['approve', 'redirect']) {
      expect(finish).toHaveBeenCalledWith('ctl-' + kind, 'host-1', 'refused');
    }
    expect(await queue.getByTaskId('org_test', 'valid')).toMatchObject({ status: 'finished' });
    expect(host.report().launches).toHaveLength(0);
    expect(host.report().halted).toBe(false);
    expect(coordinator.ledger().every((entry) => entry.taskId === 'valid')).toBe(true);
  });

  it('does not call the step6 planner while the org stop latch is set', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-stop-'));
    const queue = createMemoryQueue();
    let calls = 0;
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-2',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-2',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      orgStop: { isSet: async () => true, set: async () => undefined },
      livePlanner: {
        answer: async () => {
          calls += 1;
          return { kind: 'answer', text: 'should not run' };
        },
      },
    });
    await queue.enqueue({
      id: 'q-stop',
      organizationId: 'org_test',
      taskId: 'stop',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    expect(calls).toBe(0);
    expect(host.report().halted).toBe(true);
    expect(host.report().launches).toHaveLength(0);
    expect(await queue.getByTaskId('org_test', 'stop')).toMatchObject({ status: 'queued' });
  });

  it('reserves the maximum step6 cost and settles provider usage without launching', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-spend-'));
    const queue = createMemoryQueue();
    const coordinator = createExecutionCoordinator({
      slots: 1,
      root,
      limits: SPEND_LIMITS_OFF,
      workerId: 'host-1',
    });
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator,
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      livePlanner: {
        model: 'gpt-6.2-sol',
        answer: async () => ({
          kind: 'answer',
          text: 'About 150,000.',
          usage: {
            inputTokens: 20,
            cachedInputTokens: 4,
            outputTokens: 5,
            source: 'provider' as const,
          },
        }),
      },
    });
    await queue.enqueue({
      id: 'q-priced',
      organizationId: 'org_test',
      taskId: 'priced',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    const row = coordinator.ledger().find((item) => item.taskId === 'priced');
    expect(row).toMatchObject({
      state: 'settled',
      measurement: 'actual',
      inputTokens: 20,
      cachedInputTokens: 4,
      outputTokens: 5,
    });
    expect(row?.reservationNano ?? 0).toBeGreaterThan(row?.costNano ?? 0);
    expect(host.report().launches).toHaveLength(0);
    expect(host.report().tasks.find((task) => task.id === 'priced')?.status).toBe('completed');
    expect(await queue.getByTaskId('org_test', 'priced')).toMatchObject({ status: 'finished' });
  });

  it('does not call the step6 planner when the reservation exceeds the limit', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-cap-'));
    const queue = createMemoryQueue();
    let calls = 0;
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      step6Spend: {
        ok: true,
        maxOutputTokens: 1024,
        limitUsd: 0.001,
        taskLimitUsd: 0.001,
        monthLimitUsd: 0.001,
        concurrency: 1,
        attempts: 1,
        limits: { taskLimitUsd: 0.001, monthLimitUsd: 0.001 },
      },
      livePlanner: {
        answer: async () => {
          calls += 1;
          return { kind: 'answer', text: 'should not run' };
        },
      },
    });
    await queue.enqueue({
      id: 'q-capped',
      organizationId: 'org_test',
      taskId: 'capped',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    expect(calls).toBe(0);
    expect(host.report().reasons.capped).toBe('task');
    expect(host.report().launches).toHaveLength(0);
    expect(await queue.getByTaskId('org_test', 'capped')).toMatchObject({ status: 'refused' });
  });

  it('cancels an in-flight step6 answer and does not launch', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-cancel-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      livePlanner: {
        answer: (input) =>
          new Promise((resolve) => {
            void queue
              .enqueueControl({
                id: 'ctrl-cancel',
                organizationId: 'org_test',
                kind: 'cancel',
                taskId: 'live',
                nowMs: 1,
              })
              .then(() => {
                const timer = setInterval(() => {
                  if (input.signal?.aborted) {
                    clearInterval(timer);
                    resolve({ kind: 'stopped' });
                  }
                }, 10);
              });
          }),
      },
    });
    await queue.enqueue({
      id: 'q-live',
      organizationId: 'org_test',
      taskId: 'live',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    expect(host.report().reasons.live).toBe('cancelled');
    expect(host.report().launches).toHaveLength(0);
    expect(await queue.getByTaskId('org_test', 'live')).toMatchObject({ status: 'cancelled' });
    const row = host.report().usage.find((item) => item.taskId === 'live');
    expect(row?.state).toBe('uncertain');
    expect(row?.costNano).toBeGreaterThan(0);
  });

  it('releases a step6 reservation only when the provider request never started', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-unsent-'));
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      livePlanner: {
        answer: async () => ({ kind: 'stopped', sent: false }),
      },
    });
    await queue.enqueue({
      id: 'q-unsent',
      organizationId: 'org_test',
      taskId: 'unsent',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    expect(host.report().usage.find((item) => item.taskId === 'unsent')?.state).toBe('released');
  });

  it('reserves the default 4096-token worst case and refuses a call the ceiling cannot cover', async () => {
    const objective = 'In one sentence, what permitted websites can you read?';
    const payload = payloadFromObjective(objective)!;
    const reservedOutput = conversationReservedOutputTokens(6144);
    const expected =
      maxReservationNano({
        provider: 'openai',
        model: 'gpt-6.2-sol',
        inputTokens: conversationReservedInputTokens(payload, 1),
        maxOutputTokens: reservedOutput,
        concurrency: 1,
        retries: 1,
      }).nano +
      maxReservationNano({
        provider: 'openai',
        model: 'gpt-6.2-sol',
        inputTokens: conversationSynthesisReservedInputTokens(payload, 1),
        maxOutputTokens: reservedOutput,
        concurrency: 1,
        retries: 1,
      }).nano *
        7 +
      8 * 10_000_000;
    expect(defaultStep6Spend().maxOutputTokens).toBe(4096);
    expect(expected).toBeLessThan(2.4 * 1_000_000_000);
    const run = async (limitUsd: number) => {
      const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-default-'));
      const queue = createMemoryQueue();
      const coordinator = createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      });
      let calls = 0;
      const host = createExecutionHost({
        guestFirewall: async () => 'present',
        coordinator,
        queue,
        organizationId: 'org_test',
        workerId: 'host-1',
        launcher: createSlotLauncher({ root }),
        wake: createWakeLock({ platform: 'linux' }),
        now: () => 1,
        step6Spend: {
          ...defaultStep6Spend(),
          limitUsd,
          limits: { taskLimitUsd: limitUsd, monthLimitUsd: limitUsd },
        },
        livePlanner: {
          model: 'gpt-6.2-sol',
          answer: async () => {
            calls += 1;
            return { kind: 'refused', reason: 'model-error:400:unsupported_parameter' };
          },
        },
      });
      await queue.enqueue({
        id: 'q-default',
        organizationId: 'org_test',
        taskId: 'default',
        capabilityId: STEP6_READONLY_CAPABILITY,
        turns: [],
        threadRef: objective,
        nowMs: 0,
      });
      await host.tick();
      return {
        calls,
        row: coordinator.ledger().find((item) => item.taskId === 'default'),
        reason: host.report().reasons.default,
      };
    };
    const covered = await run(2.4);
    expect(covered.calls).toBe(1);
    expect(covered.row?.reservationNano).toBe(expected);
    // A provider error carries no usage: the full reservation stays counted as uncertain.
    expect(covered.row?.state).toBe('uncertain');
    expect(covered.row?.costNano).toBe(expected);
    expect(covered.reason).toBe('model-error:400:unsupported_parameter');
    // Enough for the old 1024-token reservation but not the new worst case.
    const short = await run(0.03);
    expect(short.calls).toBe(0);
    expect(short.reason).toBe('task');
  });

  it('keeps the step6 reservation uncertain when a refusal has no provider usage', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-refused-'));
    const queue = createMemoryQueue();
    const coordinator = createExecutionCoordinator({
      slots: 1,
      root,
      limits: SPEND_LIMITS_OFF,
      workerId: 'host-1',
    });
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator,
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1,
      livePlanner: {
        answer: async () => ({ kind: 'refused', reason: 'invalid-model-output' }),
      },
    });
    await queue.enqueue({
      id: 'q-refused',
      organizationId: 'org_test',
      taskId: 'refused',
      capabilityId: STEP6_READONLY_CAPABILITY,
      turns: [],
      threadRef: 'population',
      nowMs: 0,
    });
    await host.tick();
    const row = coordinator.ledger().find((item) => item.taskId === 'refused');
    expect(row?.state).toBe('uncertain');
    expect(row?.costNano).toBe(row?.reservationNano);
    expect(row?.inputTokens).toBe(0);
    expect(row?.outputTokens).toBe(0);
  });
});

describe('operational shutdown versus stops', () => {
  function stopHarness(input: {
    latch?: boolean;
    file?: () => Promise<boolean>;
    latchOnHeartbeat?: boolean;
  }) {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-opstop-'));
    const queue = createMemoryQueue();
    const writes: string[] = [];
    let latch = input.latch === true;
    const beating: TaskQueue = {
      ...queue,
      heartbeat: async (beat) => {
        if (input.latchOnHeartbeat) latch = true;
        await queue.heartbeat(beat);
      },
    };
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue: beating,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 5,
      orgStop: {
        isSet: async () => latch,
        set: async (reason) => {
          writes.push(reason);
          latch = true;
        },
      },
      fileLatch: input.file ? { isSet: input.file } : undefined,
    });
    return { host, queue, writes };
  }

  async function sigterm(host: ReturnType<typeof stopHarness>['host']): Promise<void> {
    const signal = new AbortController();
    signal.abort();
    await host.serve({ signal: signal.signal, pollMs: 1 });
  }

  it('writes no org stop and leaves the worker unhalted when no stop is present', async () => {
    const { host, writes } = stopHarness({});
    await sigterm(host);
    expect(writes).toEqual([]);
    expect(host.report().halted).toBe(false);
    expect(host.report().graceful).toBe(false);
  });

  it('a stop already present at SIGTERM still latches (org stop wins)', async () => {
    const { host, writes } = stopHarness({ latch: true });
    await sigterm(host);
    expect(writes).toEqual(['shutdown']);
    expect(host.report().halted).toBe(true);
    expect(host.report().graceful).toBe(true);
  });

  it('a stop that appears during the shutdown drain still latches', async () => {
    const { host, writes } = stopHarness({ latchOnHeartbeat: true });
    await sigterm(host);
    expect(writes).toEqual(['shutdown']);
    expect(host.report().halted).toBe(true);
  });

  it('a set or unreadable host stop file makes SIGTERM a stop', async () => {
    for (const file of [async () => true, async () => Promise.reject(new Error('EACCES'))]) {
      const { host, writes } = stopHarness({ file });
      await sigterm(host);
      expect(writes).toEqual(['shutdown']);
      expect(host.report().halted).toBe(true);
    }
  });

  it('an unexpected error during the operational drain falls back to the stop path', async () => {
    const { queue, writes } = stopHarness({});
    const broken: TaskQueue = {
      ...queue,
      heartbeat: async () => {
        throw new Error('db_blip');
      },
    };
    const failing = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({
        slots: 1,
        root: mkdtempSync(path.join(tmpdir(), 'rocket-opstop-')),
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue: broken,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root: mkdtempSync(path.join(tmpdir(), 'rocket-op-')) }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 5,
      orgStop: {
        isSet: async () => false,
        set: async (reason) => {
          writes.push(reason);
        },
      },
    });
    const signal = new AbortController();
    signal.abort();
    await failing.serve({ signal: signal.signal, pollMs: 1 });
    expect(writes).toEqual(['shutdown']);
    expect(failing.report().halted).toBe(true);
  });

  it('an error-path shutdown still latches, and a direct shutdown() is still a stop', async () => {
    const failing = stopHarness({});
    const broken = createExecutionHost({
      guestFirewall: async () => 'missing',
      coordinator: createExecutionCoordinator({ slots: 1, limits: SPEND_LIMITS_OFF }),
      queue: failing.queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root: mkdtempSync(path.join(tmpdir(), 'rocket-op-')) }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 5,
      orgStop: {
        isSet: async () => false,
        set: async (reason) => {
          failing.writes.push(reason);
        },
      },
    });
    await expect(broken.serve({ signal: new AbortController().signal, pollMs: 1 })).rejects.toThrow(
      'guest_firewall_missing',
    );
    expect(failing.writes).toEqual(['shutdown']);
    expect(broken.report().halted).toBe(true);
    const direct = stopHarness({});
    await direct.host.shutdown(5);
    expect(direct.writes).toEqual(['shutdown']);
    expect(direct.host.report().halted).toBe(true);
  });
});

describe('queued cancel hook', () => {
  it('reports a cancelled never-claimed task once, and not a missing one', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-qcancel-'));
    const queue = createMemoryQueue();
    const closed: string[] = [];
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({ slots: 1, root, limits: SPEND_LIMITS_OFF }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 0,
      claimsSuspended: () => true,
      onQueuedCancelled: async (taskId) => {
        closed.push(taskId);
      },
    });
    await enqueue(queue, { taskId: 'waiting', turns: [turn('a')] });
    for (const taskId of ['waiting', 'missing']) {
      await queue.enqueueControl({
        id: `c-${taskId}`,
        organizationId: 'org_test',
        kind: 'cancel',
        taskId,
        nowMs: 0,
      });
    }
    await host.tick();
    expect(closed).toEqual(['waiting']);
    expect(host.report().reasons).toMatchObject({ waiting: 'cancelled', missing: 'not_found' });
  });

  it('a failing queued cancel hook is logged and does not stop the tick or the control', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-qcancel-'));
    const queue = createMemoryQueue();
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      errors.push(String(line));
    });
    try {
      const host = createExecutionHost({
        guestFirewall: async () => 'present',
        coordinator: createExecutionCoordinator({ slots: 1, root, limits: SPEND_LIMITS_OFF }),
        queue,
        organizationId: 'org_test',
        workerId: 'host-1',
        launcher: createSlotLauncher({ root }),
        wake: createWakeLock({ platform: 'linux' }),
        now: () => 0,
        claimsSuspended: () => true,
        onQueuedCancelled: async () => {
          throw new Error('close failed: secret detail');
        },
      });
      await enqueue(queue, { taskId: 'waiting', turns: [turn('a')] });
      await queue.enqueueControl({
        id: 'c-waiting',
        organizationId: 'org_test',
        kind: 'cancel',
        taskId: 'waiting',
        nowMs: 0,
      });
      await host.tick();
      expect(errors).toContain('step6_cancel_close_failed');
      expect(errors.join(' ')).not.toContain('secret detail');
      expect(host.report().halted).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('execution poll interval', () => {
  it('keeps the 5 s default and accepts a faster opt-in interval', () => {
    expect(readPollMs({})).toBe(POLL_MS);
    expect(readPollMs({ CORE_EXECUTION_POLL_MS: '1000' })).toBe(1_000);
    expect(readPollMs({ CORE_EXECUTION_POLL_MS: '100' })).toBe(POLL_MS);
    expect(readPollMs({ CORE_EXECUTION_POLL_MS: 'nope' })).toBe(POLL_MS);
  });
});
