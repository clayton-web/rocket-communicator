import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  ACTIVE_EXECUTION_BACKSTOP_MS,
  blankSignals,
  createExecutionCoordinator,
  SPEND_LIMITS_OFF,
  type ProgressSignals,
  type ScriptedTurn,
} from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';

import { createWakeLock } from '../src/caffeinate.js';
import { createSlotLauncher } from '../src/launcher.js';
import { createMemoryQueue } from '../src/queue.js';
import { APPROVAL_WINDOW_MS, createExecutionHost } from '../src/worker.js';

function signals(domText: string): ProgressSignals {
  return { ...blankSignals(), url: 'https://example.test/form', domText };
}

function turn(name: string, extra: Partial<ScriptedTurn> = {}): ScriptedTurn {
  return {
    action: { type: 'click', target: `#${name}`, arguments: '' },
    signals: signals(name),
    ...extra,
  };
}

function hostWithAbortLog(now: () => number, slots: 1 | 2 | 3 = 1) {
  const root = mkdtempSync(path.join(tmpdir(), 'rocket-abort-'));
  const aborted: string[] = [];
  const launcher = createSlotLauncher({
    root,
    launch: (_scenario, options) =>
      new Promise((resolve) => {
        const finish = () => resolve({ ok: true, effects: 0 });
        if (options.signal?.aborted) finish();
        else options.signal?.addEventListener('abort', finish, { once: true });
      }),
  });
  const recorded = {
    ...launcher,
    abort(taskId: string) {
      aborted.push(taskId);
      launcher.abort?.(taskId);
    },
  };
  const queue = createMemoryQueue();
  const host = createExecutionHost({
    guestFirewall: async () => 'present',
    coordinator: createExecutionCoordinator({
      slots,
      root,
      limits: SPEND_LIMITS_OFF,
      workerId: 'host-1',
    }),
    queue,
    organizationId: 'org_test',
    workerId: 'host-1',
    launcher: recorded,
    wake: createWakeLock({ platform: 'linux' }),
    now,
  });
  return { host, queue, aborted, calls: launcher.calls };
}

describe('cancel aborts the in-flight launch', () => {
  it('aborts before every cancel path and after a coordinator duration backstop', async () => {
    let now = 1_000;
    const cancel = hostWithAbortLog(() => now);
    await cancel.queue.enqueue({
      id: 'q-cancel',
      organizationId: 'org_test',
      taskId: 'cancel-me',
      capabilityId: 'C1',
      scenario: 'hold',
      turns: [turn('a'), turn('b')],
      nowMs: now,
    });
    await cancel.host.tick();
    await cancel.queue.enqueueControl({
      id: 'ctrl-cancel',
      organizationId: 'org_test',
      kind: 'cancel',
      taskId: 'cancel-me',
      nowMs: now,
    });
    await cancel.host.tick();
    expect(cancel.aborted).toEqual(['cancel-me']);
    expect(cancel.host.report().tasks.find((task) => task.id === 'cancel-me')?.status).toBe(
      'cancelled',
    );

    now = 1_000;
    const late = hostWithAbortLog(() => now);
    await late.queue.enqueue({
      id: 'q-late',
      organizationId: 'org_test',
      taskId: 'late-approve',
      capabilityId: 'C1',
      scenario: 'hold',
      turns: [{ action: null, signals: signals('wait'), approval: true }, turn('next')],
      nowMs: now,
    });
    await late.host.tick();
    expect(late.host.report().tasks[0]?.status).toBe('awaiting_approval');
    now = 1_000 + APPROVAL_WINDOW_MS + 1;
    await late.queue.enqueueControl({
      id: 'ctrl-late',
      organizationId: 'org_test',
      kind: 'approve',
      taskId: 'late-approve',
      approvalId: 'cap-late',
      nowMs: now,
    });
    await late.host.tick();
    expect(late.aborted).toEqual(['late-approve']);
    expect(late.host.report().reasons['late-approve']).toBe('approval_window');

    now = 1_000;
    const expired = hostWithAbortLog(() => now);
    await expired.queue.enqueue({
      id: 'q-expire',
      organizationId: 'org_test',
      taskId: 'expire-me',
      capabilityId: 'C1',
      scenario: 'hold',
      turns: [{ action: null, signals: signals('wait'), approval: true }, turn('next')],
      nowMs: now,
    });
    await expired.host.tick();
    now = 1_000 + APPROVAL_WINDOW_MS + 1;
    await expired.host.tick();
    expect(expired.aborted).toEqual(['expire-me']);
    expect(expired.host.report().reasons['expire-me']).toBe('approval_window');

    const redirectCase = async (
      taskId: string,
      control: {
        redirectStatus?: number | null;
        redirectMethod?: string | null;
        redirectUrl?: string | null;
      },
    ): Promise<void> => {
      let clock = 1_000;
      const env = hostWithAbortLog(() => clock);
      await env.queue.enqueue({
        id: `q-${taskId}`,
        organizationId: 'org_test',
        taskId,
        capabilityId: 'C1',
        scenario: 'hold',
        method: 'POST',
        targetUrl: 'https://10.88.1.1:8443/submit',
        turns: [turn('a'), turn('b')],
        nowMs: clock,
      });
      await env.host.tick();
      await env.queue.enqueueControl({
        id: `ctrl-${taskId}`,
        organizationId: 'org_test',
        kind: 'redirect',
        taskId,
        nowMs: clock,
        ...control,
      });
      await env.host.tick();
      expect(env.aborted).toEqual([taskId]);
      expect(env.host.report().reasons[taskId]).toBe('redirect_refused');
    };

    await redirectCase('redirect-missing', { redirectStatus: null });
    await redirectCase('redirect-bad-url', {
      redirectStatus: 302,
      redirectMethod: 'POST',
      redirectUrl: 'not a url',
    });
    await redirectCase('redirect-other', {
      redirectStatus: 302,
      redirectMethod: 'POST',
      redirectUrl: 'https://10.88.1.1:8443/other',
    });

    now = 1_000;
    const backstop = hostWithAbortLog(() => now);
    await backstop.queue.enqueue({
      id: 'q-duration',
      organizationId: 'org_test',
      taskId: 'duration',
      capabilityId: 'C1',
      scenario: 'hold',
      turns: [
        turn('short', { activeMs: 1 }),
        turn('long', { activeMs: ACTIVE_EXECUTION_BACKSTOP_MS }),
      ],
      nowMs: now,
    });
    await backstop.host.tick();
    expect(backstop.aborted).toEqual([]);
    expect(backstop.host.report().tasks[0]?.status).toBe('running');
    await backstop.host.tick();
    expect(backstop.host.report().tasks[0]).toMatchObject({
      status: 'failed',
      stopReason: 'active_duration',
    });
    expect(backstop.aborted).toEqual(['duration']);
  });
});
