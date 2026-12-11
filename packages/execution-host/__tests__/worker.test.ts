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
  SPEND_LIMITS_OFF,
  type ProgressSignals,
  type ScriptedTurn,
} from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';

import { parseArgs } from '../src/args.js';
import { createWakeLock } from '../src/caffeinate.js';
import { assertNoCredentialArgs, databaseUrlFromEnv } from '../src/env.js';
import { createSlotLauncher } from '../src/launcher.js';
import { intendedOperationKey } from '../src/operation-key.js';
import { CLAIM_TASKS_SQL, createMemoryQueue, type TaskQueue } from '../src/queue.js';
import { APPROVAL_WINDOW_MS, createExecutionHost } from '../src/worker.js';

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

function harness(now: () => number, slots: 1 | 2 | 3 = 2) {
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
    coordinator,
    queue,
    organizationId: 'org_test',
    workerId: 'host-1',
    launcher,
    wake,
    now,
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
    const { host, queue } = harness(() => now);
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
    const operationKey = digest('approve');
    await enqueue(queue, {
      taskId: 'needs-approval',
      operationKey,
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
    const operationKey = digest('reply');
    const usage = {
      inputTokens: 8,
      cachedInputTokens: 0,
      outputTokens: 2,
      source: 'provider' as const,
    };
    await enqueue(queue, {
      taskId: 'holder',
      operationKey,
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
      operationKey,
      payloadDigest: digest('payload-b'),
      turns: [turn('peer', { consequential: { key: digest('payload-b') } })],
    });
    await host.tick();
    expect(host.report().dispatches).toEqual([{ taskId: 'holder', key: operationKey }]);
    expect(host.report().tasks.find((task) => task.id === 'peer')?.cursor).toBe(0);
    await enqueue(queue, {
      taskId: 'manual',
      operationKey,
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
      operationKey,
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
    const wake = createWakeLock({
      platform: 'darwin',
      spawnProcess: (command, args) => {
        started.push(`${command} ${args.join(' ')}`);
        return { kill: () => stopped.push(command) };
      },
    });
    wake.acquire('a');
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
    expect(parseArgs(['--fixture', '--once', '--slots', '2'])).toMatchObject({
      mode: 'fixture',
      once: true,
      slots: 2,
      databaseUrlEnv: name,
    });
    expect(() => parseArgs(['--slots', '9'])).toThrow('slot_count');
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
  });
});
