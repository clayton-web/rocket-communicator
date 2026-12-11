import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createExecutionCoordinator, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';
import { createWakeLock } from '../src/caffeinate.js';
import {
  liveRulesMatch,
  normalizeRuleset,
  readAuthoritativeRuleset,
  rulesetHash,
  validateGuestFirewallAttestation,
} from '../src/guest-firewall.js';
import { createSlotLauncher } from '../src/launcher.js';
import { createMemoryQueue } from '../src/queue.js';
import { createExecutionHost } from '../src/worker.js';

const rules = readAuthoritativeRuleset();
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

describe('authoritative firewall files', () => {
  it('treats a counter-only save as the same ruleset', () => {
    const live = rules.v4.replace('[0:0]', '[12:34]');
    expect(liveRulesMatch(live, rules.v4)).toBe(true);
    expect(normalizeRuleset(`# Generated\n${rules.v4}`)).toBe(normalizeRuleset(rules.v4));
  });

  it('fails when the live rules differ from the file', () => {
    const live = rules.v4.replace('-j DROP', '-j ACCEPT');
    expect(liveRulesMatch(live, rules.v4)).toBe(false);
  });

  it('installs those exact files from the guest provision script', () => {
    const script = readFileSync(
      path.resolve(__dirname, '../../../scripts/guest/provision-guest.sh'),
      'utf8',
    );
    expect(script).toContain(rules.v4);
    expect(script).toContain(rules.v6);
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
