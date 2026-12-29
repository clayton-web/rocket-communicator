import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createExecutionCoordinator, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';
import { createWakeLock } from '../src/caffeinate.js';
import {
  guestFirewallSuspended,
  isolatedDevHost,
  readAuthoritativeRuleset,
  rulesetHash,
  validateGuestFirewallAttestation,
} from '../src/guest-firewall.js';
import { createSlotLauncher } from '../src/launcher.js';
import { createMemoryQueue } from '../src/queue.js';
import { createExecutionHost } from '../src/worker.js';

const repoRules = path.resolve(__dirname, '../../../scripts/guest');
const rules = readAuthoritativeRuleset(repoRules);
const hash = rulesetHash(rules.v4, rules.v6);
const bootId = '11111111-1111-1111-1111-111111111111';
const marker = `boot-id ${bootId}\nhash ${hash}\n`;
const stat = { uid: 0, mode: 0o100444, isSymbolicLink: false };

function host(firewall: () => Promise<'present' | 'missing' | 'unverified'>, stop?: () => void) {
  const root = mkdtempSync(path.join(tmpdir(), 'rocket-fw-'));
  const queue = createMemoryQueue();
  let claims = 0;
  const claim = queue.claim.bind(queue);
  queue.claim = async (input) => {
    claims += 1;
    return claim(input);
  };
  const running = createExecutionHost({
    coordinator: createExecutionCoordinator({
      slots: 1,
      root,
      limits: SPEND_LIMITS_OFF,
      workerId: 'host-1',
    }),
    queue,
    organizationId: 'org_test',
    workerId: 'host-1',
    guestFirewall: firewall,
    launcher: {
      ...createSlotLauncher({ root }),
      ...(stop ? { stop } : {}),
    },
    wake: createWakeLock({ platform: 'linux' }),
    now: () => 0,
  });
  return { host: running, claims: () => claims };
}

describe('isolated dev host', () => {
  it('skips the Linux marker only when CORE_ISOLATED_DEV_HOST is exactly true', () => {
    expect(isolatedDevHost({})).toBe(false);
    expect(isolatedDevHost({ CORE_ISOLATED_DEV_HOST: 'TRUE' })).toBe(false);
    expect(isolatedDevHost({ CORE_ISOLATED_DEV_HOST: 'true' })).toBe(true);
  });
});

describe('authoritative firewall files', () => {
  it('installs those exact files from the guest provision script', () => {
    const script = readFileSync(
      path.resolve(__dirname, '../../../scripts/guest/provision-guest.sh'),
      'utf8',
    );
    expect(script).toContain(rules.v4);
    expect(script).toContain(rules.v6);
    const verifier = readFileSync(
      path.resolve(__dirname, '../../../scripts/guest/rocket-guest-firewall'),
      'utf8',
    );
    expect(script).toContain(verifier);
  });
});

describe('firewall marker', () => {
  it('accepts a root-owned marker for this boot and this hash', () => {
    expect(
      validateGuestFirewallAttestation({
        text: marker,
        stat,
        bootId,
        expectedHash: hash,
      }),
    ).toBe('present');
  });

  it('refuses a missing marker, a stale boot id, and a hash mismatch', () => {
    expect(
      validateGuestFirewallAttestation({
        text: null,
        stat: null,
        bootId,
        expectedHash: hash,
      }),
    ).toBe('missing');
    expect(
      validateGuestFirewallAttestation({
        text: marker.replace(bootId, '22222222-2222-2222-2222-222222222222'),
        stat,
        bootId,
        expectedHash: hash,
      }),
    ).toBe('missing');
    expect(
      validateGuestFirewallAttestation({
        text: marker.replace(hash, 'a'.repeat(64)),
        stat,
        bootId,
        expectedHash: hash,
      }),
    ).toBe('missing');
  });

  it('does not trust a marker rocket could write', () => {
    expect(
      validateGuestFirewallAttestation({
        text: marker,
        stat: { ...stat, uid: 1000 },
        bootId,
        expectedHash: hash,
      }),
    ).toBe('unverified');
    expect(
      validateGuestFirewallAttestation({
        text: marker,
        stat: { ...stat, mode: 0o100666 },
        bootId,
        expectedHash: hash,
      }),
    ).toBe('unverified');
  });
});

describe('worker firewall gate', () => {
  it('claims when the marker is accepted', async () => {
    const running = host(async () => 'present');
    await running.host.tick();
    expect(running.claims()).toBe(1);
  });

  it('does not claim when the marker is missing and still shuts down', async () => {
    let stopped = false;
    const running = host(
      async () => 'missing',
      () => {
        stopped = true;
      },
    );
    await expect(
      running.host.serve({ signal: new AbortController().signal, pollMs: 1_000, maxPolls: 1 }),
    ).rejects.toThrow('guest_firewall_missing');
    expect(running.claims()).toBe(0);
    expect(stopped).toBe(true);
  });

  it('fails closed when the checker is omitted or unverifiable', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-fw-'));
    const queue = createMemoryQueue();
    const omitted = createExecutionHost({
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
      now: () => 0,
    });
    await expect(omitted.tick()).rejects.toThrow('guest_firewall_unverified');
  });
});

describe('first-failure suspension', () => {
  it('reads the root flag and fails closed when it cannot be read', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rocket-suspend-'));
    const flag = path.join(dir, 'guest-firewall-suspend');
    expect(guestFirewallSuspended(flag)).toBe(false);
    writeFileSync(flag, 'failures 1\n');
    expect(guestFirewallSuspended(flag)).toBe(true);
    // ENOTDIR: the path cannot be checked, so it counts as suspended.
    expect(guestFirewallSuspended(path.join(flag, 'inner'))).toBe(true);
  });

  it('does not claim while suspended or when the flag check throws, and claims after it clears', async () => {
    let suspended: boolean | 'throw' = true;
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-fw-'));
    const queue = createMemoryQueue();
    let claims = 0;
    const claim = queue.claim.bind(queue);
    queue.claim = async (input) => {
      claims += 1;
      return claim(input);
    };
    const running = createExecutionHost({
      coordinator: createExecutionCoordinator({
        slots: 1,
        root,
        limits: SPEND_LIMITS_OFF,
        workerId: 'host-1',
      }),
      queue,
      organizationId: 'org_test',
      workerId: 'host-1',
      guestFirewall: async () => 'present',
      claimsSuspended: () => {
        if (suspended === 'throw') throw new Error('EACCES');
        return suspended;
      },
      launcher: createSlotLauncher({ root }),
      wake: createWakeLock({ platform: 'linux' }),
      now: () => 0,
    });
    await running.tick();
    expect(claims).toBe(0);
    suspended = 'throw';
    await running.tick();
    expect(claims).toBe(0);
    expect(running.report().halted).toBe(false);
    suspended = false;
    await running.tick();
    expect(claims).toBe(1);
  });

  it('pauses the gate of every in-flight scenario and aborts one it cannot tell', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-pause-'));
    const runA = mkdtempSync(path.join(tmpdir(), 'rocket-run-'));
    const missing = path.join(runA, 'gone', 'run');
    const releases: Array<() => void> = [];
    const signals = new Map<string, AbortSignal>();
    const launcher = createSlotLauncher({
      root,
      launch: (scenario, options) => {
        options.onRunDir?.(scenario === 'a' ? runA : missing);
        if (options.signal) signals.set(scenario, options.signal);
        return new Promise((resolve) => {
          releases.push(() => resolve({ ok: true, effects: 0 }));
        });
      },
    });
    const request = (taskId: string, scenario: string) => ({
      taskId,
      slotIndex: 0,
      profileDir: path.join(root, taskId),
      runDir: path.join(root, taskId, 'run'),
      uidStart: 100000,
      uidCount: 16,
      scenario,
    });
    const first = launcher.launch(request('task-a', 'a'));
    const pause = path.join(runA, 'forward-pause');
    expect(existsSync(pause)).toBe(false);
    launcher.pauseForwards?.(true);
    expect(existsSync(pause)).toBe(true);
    expect(signals.get('a')?.aborted).toBe(false);
    const second = launcher.launch(request('task-b', 'b'));
    expect(signals.get('b')?.aborted).toBe(true);
    launcher.pauseForwards?.(false);
    expect(existsSync(pause)).toBe(false);
    for (const release of releases) release();
    await Promise.all([first, second]);
  });
});
