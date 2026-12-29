const chr96 = String.fromCharCode(96);
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createExecutionCoordinator, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createWakeLock } from '../src/caffeinate.js';
import { classifyDatabaseError } from '../src/db-transient.js';
import { createSlotLauncher } from './fixture-launcher.js';
import { createMemoryQueue, type TaskQueue } from '../src/queue.js';
import {
  defaultTransientFailureFile,
  fileTransientFailureLog,
  memoryTransientFailureLog,
  TRANSIENT_FAILURE_WINDOW_MS,
} from '../src/transient-failures.js';
import { createExecutionHost } from '../src/worker.js';

function prismaError(
  code: string | undefined,
  message: string,
  name = 'PrismaClientKnownRequestError',
) {
  const error = new Error(message) as Error & { code?: string };
  error.name = name;
  if (code) error.code = code;
  return error;
}

describe('transient database error classifier', () => {
  it.each([
    ['P1001', prismaError('P1001', "Can't reach database server at db")],
    ['P1002', prismaError('P1002', 'The database server was reached but timed out.')],
    ['P1008', prismaError('P1008', 'Operations timed out')],
    ['P1017', prismaError('P1017', 'Server has closed the connection.')],
    [
      'P2024',
      prismaError('P2024', 'Timed out fetching a new connection from the connection pool.'),
    ],
    [
      'terminated backend P2010/57P01',
      prismaError(
        'P2010',
        'Raw query failed. Code: ' +
          chr96 +
          '57P01' +
          chr96 +
          '. Message: ' +
          chr96 +
          'FATAL: terminating connection due to administrator command' +
          chr96,
      ),
    ],
    ['connection failure 08006', Object.assign(new Error('x'), { code: '08006' })],
    ['cannot connect now 57P03', Object.assign(new Error('x'), { meta: { code: '57P03' } })],
    ['ECONNRESET', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })],
    ['ETIMEDOUT', Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' })],
    ['EPIPE', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })],
    [
      'unreachable init',
      prismaError(
        undefined,
        "Can't reach database server at 127.0.0.1:5432",
        'PrismaClientInitializationError',
      ),
    ],
    ['connection terminated', new Error('Connection terminated unexpectedly')],
    [
      'wrapped cause',
      Object.assign(new Error('tick failed'), {
        cause: prismaError('P1017', 'Server has closed the connection.'),
      }),
    ],
  ])('classifies %s as transient', (_label, error) => {
    expect(classifyDatabaseError(error).transient).toBe(true);
  });

  it.each([
    ['usage_missing', new Error('usage_missing')],
    ['guest_firewall_missing', new Error('guest_firewall_missing')],
    ['guest_firewall_unverified', new Error('guest_firewall_unverified')],
    [
      'authentication failure',
      prismaError(
        undefined,
        'Authentication failed against database server',
        'PrismaClientInitializationError',
      ),
    ],
    [
      'missing table P2010/42P01',
      prismaError(
        'P2010',
        'Raw query failed. Code: ' +
          chr96 +
          '42P01' +
          chr96 +
          '. Message: ' +
          chr96 +
          'relation does not exist' +
          chr96,
      ),
    ],
    ['unique violation P2002', prismaError('P2002', 'Unique constraint failed')],
    ['permission denied 42501', Object.assign(new Error('permission denied'), { code: '42501' })],
    ['unexpected', new Error('db_blip')],
    ['non-error', 'Server has closed the connection.'],
  ])('classifies %s as not transient', (_label, error) => {
    expect(classifyDatabaseError(error).transient).toBe(false);
  });

  it('labels never carry the message (no connection strings or credentials)', () => {
    const leaky = prismaError(
      'P1001',
      "Can't reach database server at secret-host:5432 user=postgres password=hunter2",
    );
    const label = classifyDatabaseError(leaky).label;
    expect(label).toBe('P1001');
    const other = classifyDatabaseError(new Error('postgresql://u:p@h/db failed oddly'));
    expect(other.label).toBe('other');
  });
});

export {};

describe('transient failure log', () => {
  it('counts failures in the window and persists across instances (restarts)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rocket-transient-'));
    const file = path.join(dir, 'state', 'transient-db-failures.json');
    const t0 = 1_000_000;
    expect(await fileTransientFailureLog(file).record(t0)).toBe(1);
    expect(await fileTransientFailureLog(file).record(t0 + 60_000)).toBe(2);
    expect(await fileTransientFailureLog(file).record(t0 + TRANSIENT_FAILURE_WINDOW_MS + 1)).toBe(
      2,
    );
    expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveLength(2);
  });

  it('a corrupt log throws, so the worker fails closed', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rocket-transient-'));
    const file = path.join(dir, 'transient-db-failures.json');
    writeFileSync(file, 'not json');
    await expect(fileTransientFailureLog(file).record(1)).rejects.toThrow();
  });

  it('defaults under the worker home', () => {
    expect(defaultTransientFailureFile({ HOME: '/home/rocket' })).toBe(
      '/home/rocket/.local/state/rocket/transient-db-failures.json',
    );
    expect(defaultTransientFailureFile({})).toBe(
      '/home/rocket/.local/state/rocket/transient-db-failures.json',
    );
  });
});

describe('serve-loop errors: transient database loss versus stops', () => {
  afterEach(() => vi.restoreAllMocks());

  function harness(input: {
    error: unknown;
    latch?: 'clear' | 'set' | 'unreadable';
    file?: () => Promise<boolean>;
    gracefulStored?: boolean;
    log?: { record(nowMs: number): Promise<number> };
    reconnect?: () => Promise<void>;
  }) {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-transient-'));
    const queue = createMemoryQueue();
    const writes: string[] = [];
    let latch: 'clear' | 'set' = input.latch === 'set' ? 'set' : 'clear';
    let thrown = false;
    const failing: TaskQueue = {
      ...queue,
      sweepLost: async (now) => {
        if (!thrown) {
          thrown = true;
          throw input.error;
        }
        return queue.sweepLost(now);
      },
    };
    const reconnects: number[] = [];
    const coordinator = createExecutionCoordinator({
      slots: 1,
      root,
      limits: SPEND_LIMITS_OFF,
      workerId: 'host-1',
    });
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator,
      queue: failing,
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 1_000,
      orgStop: {
        isSet: async () => {
          if (input.latch === 'unreadable') throw new Error('Server has closed the connection.');
          return latch === 'set';
        },
        set: async (reason) => {
          writes.push(reason);
          latch = 'set';
        },
      },
      fileLatch: input.file ? { isSet: input.file } : undefined,
      transientFailures: input.log ?? memoryTransientFailureLog(),
      reconnectDatabase: async () => {
        reconnects.push(1);
        await input.reconnect?.();
      },
    });
    return { host, writes, reconnects, coordinator };
  }

  const dropped = () => prismaError('P1017', 'Server has closed the connection.');

  async function serveFailing(host: {
    serve(i: { signal: AbortSignal; pollMs?: number }): Promise<void>;
  }) {
    return host.serve({ signal: new AbortController().signal, pollMs: 1 });
  }

  it('transient error with no stop present: operational shutdown, no org stop, not halted', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { host, writes, reconnects } = harness({ error: dropped() });
    await expect(serveFailing(host)).rejects.toThrow('Server has closed the connection.');
    expect(writes).toEqual([]);
    expect(host.report().halted).toBe(false);
    expect(host.report().graceful).toBe(false);
    expect(reconnects).toHaveLength(1);
    expect(logged.mock.calls.map((c) => String(c[0]))).toContain(
      'execution_host_error class=transient_db code=P1017 shutdown=operational transient_count=1',
    );
  });

  it('transient error with an existing org stop: stop path, the stop is kept', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { host, writes } = harness({ error: dropped(), latch: 'set' });
    await expect(serveFailing(host)).rejects.toThrow();
    expect(writes).toEqual(['shutdown']);
    expect(host.report().halted).toBe(true);
  });

  it('transient error with an unreadable org stop read: stop path', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { host, writes } = harness({ error: dropped(), latch: 'unreadable' });
    await expect(serveFailing(host)).rejects.toThrow();
    expect(writes).toEqual(['shutdown']);
    expect(host.report().halted).toBe(true);
  });

  it('transient error with a set or unreadable host stop file: stop path', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const file of [async () => true, async () => Promise.reject(new Error('EACCES'))]) {
      const { host, writes } = harness({ error: dropped(), file });
      await expect(serveFailing(host)).rejects.toThrow();
      expect(writes).toEqual(['shutdown']);
      expect(host.report().halted).toBe(true);
    }
  });

  it('non-transient errors keep the stop path and are logged with their class', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const error of [
      new Error('usage_missing'),
      new Error('db_blip'),
      prismaError('P2002', 'Unique constraint failed'),
    ]) {
      const { host, writes, reconnects } = harness({ error });
      await expect(serveFailing(host)).rejects.toThrow();
      expect(writes).toEqual(['shutdown']);
      expect(host.report().halted).toBe(true);
      expect(reconnects).toHaveLength(0);
    }
    expect(logged.mock.calls.map((c) => String(c[0]))).toContain(
      'execution_host_error class=other code=other shutdown=stop',
    );
  });

  it('a firewall error keeps the stop path', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-transient-'));
    const writes: string[] = [];
    const host = createExecutionHost({
      guestFirewall: async () => 'missing',
      coordinator: createExecutionCoordinator({ slots: 1, root, limits: SPEND_LIMITS_OFF }),
      queue: createMemoryQueue(),
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 5,
      orgStop: { isSet: async () => false, set: async (reason) => void writes.push(reason) },
      transientFailures: memoryTransientFailureLog(),
    });
    await expect(serveFailing(host)).rejects.toThrow('guest_firewall_missing');
    expect(writes).toEqual(['shutdown']);
    expect(host.report().halted).toBe(true);
  });

  it('the 5th transient failure within the window latches; earlier ones do not', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = memoryTransientFailureLog();
    for (let n = 1; n <= 4; n += 1) {
      const { host, writes } = harness({ error: dropped(), log });
      await expect(serveFailing(host)).rejects.toThrow();
      expect(writes).toEqual([]);
    }
    const fifth = harness({ error: dropped(), log });
    await expect(serveFailing(fifth.host)).rejects.toThrow();
    expect(fifth.writes).toEqual(['shutdown']);
    expect(fifth.host.report().halted).toBe(true);
    expect(fifth.reconnects).toHaveLength(1);
  });

  it('an unrecordable failure count fails closed to the stop path', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { host, writes, reconnects } = harness({
      error: dropped(),
      log: { record: async () => Promise.reject(new Error('EACCES')) },
    });
    await expect(serveFailing(host)).rejects.toThrow();
    expect(writes).toEqual(['shutdown']);
    expect(reconnects).toHaveLength(1);
  });

  it('without a failure log configured, a transient error keeps the stop path', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-transient-'));
    const writes: string[] = [];
    const queue = createMemoryQueue();
    const host = createExecutionHost({
      guestFirewall: async () => 'present',
      coordinator: createExecutionCoordinator({ slots: 1, root, limits: SPEND_LIMITS_OFF }),
      queue: { ...queue, sweepLost: async () => Promise.reject(dropped()) },
      organizationId: 'org_test',
      workerId: 'host-1',
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 5,
      orgStop: { isSet: async () => false, set: async (reason) => void writes.push(reason) },
    });
    await expect(serveFailing(host)).rejects.toThrow();
    expect(writes).toEqual(['shutdown']);
  });
});
