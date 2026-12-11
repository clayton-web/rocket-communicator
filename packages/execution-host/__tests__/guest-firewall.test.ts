import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createExecutionCoordinator, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';
import { createWakeLock } from '../src/caffeinate.js';
import {
  assessGuestFirewall,
  classifyFirewallReads,
  type GuestFirewallState,
} from '../src/guest-firewall.js';
import { createSlotLauncher } from '../src/launcher.js';
import { createMemoryQueue } from '../src/queue.js';
import { createExecutionHost } from '../src/worker.js';

const PRESENT_V4 = [
  '-A ROCKET_GUEST -d 10.0.0.0/8 -j DROP',
  '-A ROCKET_GUEST -d 172.16.0.0/12 -j DROP',
  '-A ROCKET_GUEST -d 192.168.0.0/16 -j DROP',
  '-A ROCKET_GUEST -d 169.254.0.0/16 -j DROP',
  '-A ROCKET_GUEST -d 100.64.0.0/10 -j DROP',
  '-A ROCKET_GUEST -d 192.168.5.2/32 -j DROP',
].join('\n');
const PRESENT_V6 = [
  '-A ROCKET_GUEST -d fe80::/10 -j DROP',
  '-A ROCKET_GUEST -d fc00::/7 -j DROP',
].join('\n');

function host(firewall: () => Promise<GuestFirewallState>) {
  const root = mkdtempSync(path.join(tmpdir(), 'rocket-fw-'));
  const queue = createMemoryQueue();
  let claims = 0;
  const claim = queue.claim.bind(queue);
  queue.claim = async (input) => {
    claims += 1;
    return claim(input);
  };
  const coordinator = createExecutionCoordinator({
    slots: 1,
    root,
    limits: SPEND_LIMITS_OFF,
    workerId: 'host-1',
  });
  const running = createExecutionHost({
    coordinator,
    queue,
    organizationId: 'org_test',
    workerId: 'host-1',
    launcher: createSlotLauncher({ root }),
    wake: createWakeLock({ platform: 'linux' }),
    now: () => 0,
    guestFirewall: firewall,
  });
  return { host: running, claims: () => claims };
}

describe('guest firewall rules', () => {
  it('accepts both families when every required drop is present', () => {
    expect(assessGuestFirewall(PRESENT_V4, PRESENT_V6)).toBe('present');
  });

  it('is missing when a required drop is absent', () => {
    expect(
      assessGuestFirewall(PRESENT_V4.replace('100.64.0.0/10', '100.64.0.0/11'), PRESENT_V6),
    ).toBe('missing');
    expect(assessGuestFirewall(PRESENT_V4, '-A ROCKET_GUEST -d fe80::/10 -j DROP')).toBe('missing');
  });

  it('is unverifiable when a binary is missing or the command is denied', () => {
    expect(
      classifyFirewallReads(
        { status: null, stdout: '', stderr: '', error: { code: 'ENOENT' } },
        { status: 0, stdout: PRESENT_V6, stderr: '' },
      ),
    ).toBe('unverified');
    expect(
      classifyFirewallReads(
        { status: 4, stdout: '', stderr: 'iptables: Permission denied (you must be root)' },
        { status: 0, stdout: PRESENT_V6, stderr: '' },
      ),
    ).toBe('unverified');
  });
});

describe('worker firewall gate', () => {
  it('claims when the rules are present', async () => {
    const running = host(async () => 'present');
    await running.host.tick();
    expect(running.claims()).toBe(1);
    expect(running.host.report().launches).toEqual([]);
  });

  it('does not claim and exits clearly when the rules are missing', async () => {
    const running = host(async () => 'missing');
    await expect(running.host.tick()).rejects.toThrow('guest_firewall_missing');
    expect(running.claims()).toBe(0);
    expect(running.host.report().halted).toBe(true);
    expect(running.host.report().launches).toEqual([]);
  });

  it('does not claim when the check cannot be verified', async () => {
    const denied = host(async () => {
      throw new Error('EPERM');
    });
    await expect(denied.host.tick()).rejects.toThrow('guest_firewall_unverified');
    expect(denied.claims()).toBe(0);
    const unreadable = host(async () => 'unverified');
    await expect(unreadable.host.tick()).rejects.toThrow('guest_firewall_unverified');
    expect(unreadable.claims()).toBe(0);
  });
});
