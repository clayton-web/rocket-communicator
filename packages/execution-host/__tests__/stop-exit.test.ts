import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createExecutionCoordinator, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWakeLock } from '../src/caffeinate.js';
import { createSlotLauncher } from './fixture-launcher.js';
import { createMemoryQueue } from '../src/queue.js';
import { createExecutionHost } from '../src/worker.js';
import {
  exitStatusForError,
  exitStatusForReport,
  main,
  ORG_STOP_EXIT_STATUS,
  publicStopReason,
} from '../src/cli.js';
import type { HostReport } from '../src/worker.js';

const state = vi.hoisted(() => ({
  firewall: 'present' as 'present' | 'missing' | 'unverified',
  failWith: null as string | null,
  orgStops: [] as string[],
}));

vi.mock('@aicaa/db', () => ({
  createPrismaClient: () => ({ $connect: async () => {}, $disconnect: async () => {} }),
}));

// Run the real worker, with an in-memory queue and a recording org-stop, in place of the database session.
vi.mock('../src/session.js', () => ({
  runOnDatabase: async () => {
    if (state.failWith) throw new Error(state.failWith);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-exit-'));
    const host = createExecutionHost({
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue: createMemoryQueue(),
      organizationId: 'org_test',
      workerId: 'host-1',
      guestFirewall: async () => state.firewall,
      orgStop: {
        isSet: async () => state.orgStops.length > 0,
        set: async (reason) => {
          state.orgStops.push(reason);
        },
      },
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 0,
    });
    await host.serve({ signal: new AbortController().signal, pollMs: 1, maxPolls: 1 });
    return host.report();
  },
}));

function report(halted: boolean): HostReport {
  return {
    durable: true,
    slots: 1,
    launches: [],
    usage: [],
    redirects: [],
    reasons: {},
    tasks: [],
    dispatches: [],
    halted,
    graceful: halted,
    stopWriteError: null,
    step6: [],
  };
}

describe('stop exit status', () => {
  it('uses 77 when a stop halted the worker, so systemd does not restart it', () => {
    expect(ORG_STOP_EXIT_STATUS).toBe(77);
    expect(exitStatusForReport(report(true))).toBe(77);
  });

  it('uses 0 when the worker was not stopped', () => {
    expect(exitStatusForReport(report(false))).toBe(0);
  });

  it('uses 77 for guest firewall loss and 1 for any other error', () => {
    expect(exitStatusForError('guest_firewall_missing')).toBe(77);
    expect(exitStatusForError('guest_firewall_unverified')).toBe(77);
    expect(exitStatusForError('database_connection_failed')).toBe(1);
    expect(exitStatusForError('usage_missing')).toBe(1);
    expect(exitStatusForError('execution_host_failed')).toBe(1);
    expect(exitStatusForError('')).toBe(1);
  });
});

describe('main exit code', () => {
  const live = ['--live', '--worker-id', 'w1', '--organization-id', 'org_test'];
  let stderr: string[];

  beforeEach(() => {
    state.firewall = 'present';
    state.failWith = null;
    state.orgStops = [];
    stderr = [];
    process.exitCode = undefined;
    process.env.ROCKET_TEST_DATABASE_URL = 'postgresql://x@127.0.0.1/none';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.exitCode = undefined;
    delete process.env.ROCKET_TEST_DATABASE_URL;
    vi.restoreAllMocks();
  });

  const withDb = [...live, '--database-url-env', 'ROCKET_TEST_DATABASE_URL'];

  it('exits 77 after the worker writes the org stop on guest firewall loss', async () => {
    state.firewall = 'missing';
    await main(withDb);
    expect(state.orgStops).toEqual(['shutdown']);
    expect(stderr.join('')).toContain('guest_firewall_missing');
    expect(process.exitCode).toBe(77);
  });

  it('exits 77 when the firewall cannot be verified', async () => {
    state.firewall = 'unverified';
    await main(withDb);
    expect(state.orgStops).toEqual(['shutdown']);
    expect(process.exitCode).toBe(77);
  });

  it('still exits 1 for an ordinary error, which may restart', async () => {
    state.failWith = 'some_unexpected_error';
    await main(withDb);
    expect(process.exitCode).toBe(1);
    expect(stderr.join('')).toContain('execution_host_failed');
    expect(state.orgStops).toEqual([]);
  });

  it('still exits 1 for a bad argument', async () => {
    await main(['--live']);
    expect(process.exitCode).toBe(1);
  });
});

describe('public stop reason', () => {
  it('does not label a completed task launch_failed', () => {
    expect(publicStopReason({ status: 'completed', stopReason: null }, 'launch_failed')).toBeNull();
    expect(publicStopReason({ status: 'running', stopReason: null }, 'launch_failed')).toBe(
      'launch_failed',
    );
    expect(publicStopReason({ status: 'failed', stopReason: 'action_backstop' }, undefined)).toBe(
      'action_backstop',
    );
  });
});
