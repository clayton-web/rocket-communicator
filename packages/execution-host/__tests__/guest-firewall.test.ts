import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createExecutionCoordinator, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';
import { createWakeLock } from '../src/caffeinate.js';
import {
  GUEST_FIREWALL_CANON,
  GUEST_FIREWALL_V4_RULES,
  GUEST_FIREWALL_V6_RULES,
  assessGuestFirewall,
  guestFirewallDigest,
  validateGuestFirewallAttestation,
} from '../src/guest-firewall.js';
import { createSlotLauncher } from '../src/launcher.js';
import { createMemoryQueue } from '../src/queue.js';
import { createExecutionHost } from '../src/worker.js';

const JUMP = '-A OUTPUT -j ROCKET_GUEST';

function table(chain: readonly string[], output: readonly string[] = [JUMP]): string {
  return [...chain, ...output].join('\n');
}

const PRESENT_V4 = table(GUEST_FIREWALL_V4_RULES);
const PRESENT_V6 = table(GUEST_FIREWALL_V6_RULES);

function host(firewall: () => Promise<'present' | 'missing' | 'unverified'>, stop?: () => void) {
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
    launcher: {
      ...createSlotLauncher({ root }),
      ...(stop ? { stop } : {}),
    },
    wake: createWakeLock({ platform: 'linux' }),
    now: () => 0,
    guestFirewall: firewall,
  });
  return { host: running, claims: () => claims };
}

describe('guest firewall rules', () => {
  it('accepts the canonical chains when the OUTPUT jump is first', () => {
    expect(assessGuestFirewall(PRESENT_V4, PRESENT_V6)).toBe('present');
  });

  it('rejects an unhooked chain', () => {
    expect(assessGuestFirewall(GUEST_FIREWALL_V4_RULES.join('\n'), PRESENT_V6)).toBe('missing');
  });

  it('rejects drops that are only on INPUT or FORWARD', () => {
    const misplaced = GUEST_FIREWALL_V4_RULES.map((line) =>
      line.replace('-A ROCKET_GUEST', '-A INPUT'),
    ).join('\n');
    expect(assessGuestFirewall(`${misplaced}\n${JUMP}`, PRESENT_V6)).toBe('missing');
  });

  it('rejects a protocol-scoped or negated drop', () => {
    const scoped = GUEST_FIREWALL_V4_RULES.map((line) =>
      line.includes('10.0.0.0/8') ? line.replace('-d 10.0.0.0/8', '-p tcp -d 10.0.0.0/8') : line,
    );
    expect(assessGuestFirewall(table(scoped), PRESENT_V6)).toBe('missing');
    const negated = GUEST_FIREWALL_V4_RULES.map((line) =>
      line.includes('10.0.0.0/8') ? '-A ROCKET_GUEST ! -d 10.0.0.0/8 -j DROP' : line,
    );
    expect(assessGuestFirewall(table(negated), PRESENT_V6)).toBe('missing');
  });

  it('rejects an ACCEPT before the drops', () => {
    expect(assessGuestFirewall(`-A OUTPUT -j ACCEPT\n${PRESENT_V4}`, PRESENT_V6)).toBe('missing');
    const early = ['-A ROCKET_GUEST -j ACCEPT', ...GUEST_FIREWALL_V4_RULES];
    expect(assessGuestFirewall(table(early), PRESENT_V6)).toBe('missing');
  });

  it('matches the canon embedded in the guest provision script', () => {
    const script = readFileSync(
      path.resolve(__dirname, '../../../scripts/guest/provision-guest.sh'),
      'utf8',
    );
    const marker = "cat <<'CANON'\n";
    const start = script.indexOf(marker);
    const end = script.indexOf('\nCANON\n', start);
    const canon = script.slice(start + marker.length, end + 1);
    expect(canon).toBe(GUEST_FIREWALL_CANON);
    expect(guestFirewallDigest(canon)).toBe(guestFirewallDigest());
  });
});

describe('firewall attestation', () => {
  const bootId = '11111111-1111-1111-1111-111111111111';
  const digest = guestFirewallDigest();
  const text = `boot-id ${bootId}\nat 1000\ndigest ${digest}\n`;
  const stat = { uid: 0, mode: 0o100444, isSymbolicLink: false };

  it('accepts a root-owned attestation for this boot', () => {
    expect(
      validateGuestFirewallAttestation({
        text,
        stat,
        bootId,
        nowMs: 2_000,
        expectedDigest: digest,
      }),
    ).toBe('present');
  });

  it('refuses a missing, stale, or mismatched attestation', () => {
    expect(
      validateGuestFirewallAttestation({
        text: null,
        stat: null,
        bootId,
        nowMs: 2_000,
        expectedDigest: digest,
      }),
    ).toBe('missing');
    expect(
      validateGuestFirewallAttestation({
        text: text.replace(bootId, '22222222-2222-2222-2222-222222222222'),
        stat,
        bootId,
        nowMs: 2_000,
        expectedDigest: digest,
      }),
    ).toBe('missing');
    expect(
      validateGuestFirewallAttestation({
        text: text.replace(digest, 'a'.repeat(64)),
        stat,
        bootId,
        nowMs: 2_000,
        expectedDigest: digest,
      }),
    ).toBe('missing');
  });

  it('does not trust a file rocket could write', () => {
    expect(
      validateGuestFirewallAttestation({
        text,
        stat: { ...stat, uid: 1000 },
        bootId,
        nowMs: 2_000,
        expectedDigest: digest,
      }),
    ).toBe('unverified');
    expect(
      validateGuestFirewallAttestation({
        text,
        stat: { ...stat, mode: 0o100666 },
        bootId,
        nowMs: 2_000,
        expectedDigest: digest,
      }),
    ).toBe('unverified');
  });
});

describe('worker firewall gate', () => {
  it('claims when the attestation is accepted', async () => {
    const running = host(async () => 'present');
    await running.host.tick();
    expect(running.claims()).toBe(1);
  });

  it('does not claim when the attestation is missing and still shuts down', async () => {
    let stopped = false;
    const running = host(
      async () => 'missing',
      () => {
        stopped = true;
      },
    );
    const signal = new AbortController().signal;
    await expect(running.host.serve({ signal, pollMs: 1_000, maxPolls: 1 })).rejects.toThrow(
      'guest_firewall_missing',
    );
    expect(running.claims()).toBe(0);
    expect(stopped).toBe(true);
  });

  it('fails closed when the checker is omitted or unverifiable', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rocket-fw-'));
    const queue = createMemoryQueue();
    let claims = 0;
    const claim = queue.claim.bind(queue);
    queue.claim = async (input) => {
      claims += 1;
      return claim(input);
    };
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
    expect(claims).toBe(0);
    const denied = host(async () => {
      throw new Error('EPERM');
    });
    await expect(denied.host.tick()).rejects.toThrow('guest_firewall_unverified');
  });
});
