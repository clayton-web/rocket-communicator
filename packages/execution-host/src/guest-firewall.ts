import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';

/**
 * Trust model: the worker runs as the unprivileged rocket user and never
 * executes iptables. Root applies the rules, checks them, and writes
 * /run/rocket/guest-firewall. rocket can read that file and cannot write it
 * (owner root, mode 0444). The worker accepts it only when the owner, mode,
 * boot id, and digest all match. A new boot changes the boot id and clears
 * /run, so a leftover attestation cannot outlive the rules it described.
 */
export const GUEST_FIREWALL_ATTESTATION = '/run/rocket/guest-firewall';
export const GUEST_FIREWALL_CHAIN = 'ROCKET_GUEST';

export const GUEST_FIREWALL_V4_RULES = [
  '-A ROCKET_GUEST -o lo -j RETURN',
  '-A ROCKET_GUEST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN',
  '-A ROCKET_GUEST -p udp -d 192.168.5.3 --dport 53 -j RETURN',
  '-A ROCKET_GUEST -p tcp -d 192.168.5.3 --dport 53 -j RETURN',
  '-A ROCKET_GUEST -p udp -d 192.168.5.2 --dport 53 -j RETURN',
  '-A ROCKET_GUEST -p tcp -d 192.168.5.2 --dport 53 -j RETURN',
  '-A ROCKET_GUEST -p udp --dport 67 -j RETURN',
  '-A ROCKET_GUEST -p udp --dport 68 -j RETURN',
  '-A ROCKET_GUEST -d 0.0.0.0/8 -j DROP',
  '-A ROCKET_GUEST -d 10.0.0.0/8 -j DROP',
  '-A ROCKET_GUEST -d 127.0.0.0/8 -j DROP',
  '-A ROCKET_GUEST -d 100.64.0.0/10 -j DROP',
  '-A ROCKET_GUEST -d 169.254.0.0/16 -j DROP',
  '-A ROCKET_GUEST -d 172.16.0.0/12 -j DROP',
  '-A ROCKET_GUEST -d 192.0.0.0/24 -j DROP',
  '-A ROCKET_GUEST -d 192.0.2.0/24 -j DROP',
  '-A ROCKET_GUEST -d 192.168.0.0/16 -j DROP',
  '-A ROCKET_GUEST -d 198.18.0.0/15 -j DROP',
  '-A ROCKET_GUEST -d 198.51.100.0/24 -j DROP',
  '-A ROCKET_GUEST -d 203.0.113.0/24 -j DROP',
  '-A ROCKET_GUEST -d 240.0.0.0/4 -j DROP',
] as const;

export const GUEST_FIREWALL_V6_RULES = [
  '-A ROCKET_GUEST -o lo -j RETURN',
  '-A ROCKET_GUEST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN',
  '-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 133 -j RETURN',
  '-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 134 -j RETURN',
  '-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 135 -j RETURN',
  '-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 136 -j RETURN',
  '-A ROCKET_GUEST -d fc00::/7 -j DROP',
  '-A ROCKET_GUEST -d fe80::/10 -j DROP',
] as const;

export const GUEST_FIREWALL_CANON = `${GUEST_FIREWALL_V4_RULES.join('\n')}\n---\n${GUEST_FIREWALL_V6_RULES.join('\n')}\n`;

export type GuestFirewallState = 'present' | 'missing' | 'unverified';

export function guestFirewallDigest(canon = GUEST_FIREWALL_CANON): string {
  return createHash('sha256').update(canon).digest('hex');
}

function linesOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('-A '));
}

function outputRules(text: string): string[] {
  return linesOf(text).filter((line) => line.startsWith('-A OUTPUT '));
}

function chainRules(text: string): string[] {
  return linesOf(text).filter((line) => line.startsWith('-A ROCKET_GUEST '));
}

function sameRules(actual: readonly string[], expected: readonly string[]): boolean {
  return (
    actual.length === expected.length && actual.every((line, index) => line === expected[index])
  );
}

/**
 * The first OUTPUT rule must be the jump. The chain must be exactly the
 * expected lines: unconditional drops, and only the listed RETURN exceptions.
 */
export function assessGuestFirewall(v4: string, v6: string): GuestFirewallState {
  const v4Output = outputRules(v4);
  const v6Output = outputRules(v6);
  if (v4Output[0] !== '-A OUTPUT -j ROCKET_GUEST') return 'missing';
  if (v6Output[0] !== '-A OUTPUT -j ROCKET_GUEST') return 'missing';
  if (!sameRules(chainRules(v4), GUEST_FIREWALL_V4_RULES)) return 'missing';
  if (!sameRules(chainRules(v6), GUEST_FIREWALL_V6_RULES)) return 'missing';
  return 'present';
}

export interface AttestationStat {
  readonly uid: number;
  readonly mode: number;
  readonly isSymbolicLink: boolean;
}

export function parseAttestation(
  text: string,
): { bootId: string; atMs: number; digest: string } | null {
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const space = trimmed.indexOf(' ');
    if (space < 0) return null;
    fields.set(trimmed.slice(0, space), trimmed.slice(space + 1));
  }
  const bootId = fields.get('boot-id') ?? '';
  const atMs = Number(fields.get('at'));
  const digest = fields.get('digest') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(bootId)) return null;
  if (!Number.isSafeInteger(atMs) || atMs <= 0) return null;
  if (!/^[0-9a-f]{64}$/.test(digest)) return null;
  return { bootId, atMs, digest };
}

export function validateGuestFirewallAttestation(input: {
  readonly text: string | null;
  readonly stat: AttestationStat | null;
  readonly bootId: string;
  readonly nowMs: number;
  readonly expectedDigest: string;
}): GuestFirewallState {
  if (!input.text || !input.stat) return 'missing';
  if (input.stat.isSymbolicLink || input.stat.uid !== 0) return 'unverified';
  if ((input.stat.mode & 0o022) !== 0) return 'unverified';
  const parsed = parseAttestation(input.text);
  if (!parsed) return 'unverified';
  if (parsed.bootId !== input.bootId.trim()) return 'missing';
  if (parsed.atMs > input.nowMs + 5 * 60_000) return 'missing';
  if (parsed.digest !== input.expectedDigest) return 'missing';
  return 'present';
}

/** Read the root attestation. This does not run iptables. */
export function readGuestFirewallAttestation(
  file = GUEST_FIREWALL_ATTESTATION,
  bootIdFile = '/proc/sys/kernel/random/boot_id',
  nowMs = Date.now(),
): GuestFirewallState {
  let bootId: string;
  try {
    bootId = readFileSync(bootIdFile, 'utf8');
  } catch {
    return 'unverified';
  }
  let stat: AttestationStat;
  let text: string;
  try {
    const listed = lstatSync(file);
    stat = { uid: listed.uid, mode: listed.mode, isSymbolicLink: listed.isSymbolicLink() };
    if (listed.isSymbolicLink()) return 'unverified';
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? 'missing' : 'unverified';
  }
  return validateGuestFirewallAttestation({
    text,
    stat,
    bootId,
    nowMs,
    expectedDigest: guestFirewallDigest(),
  });
}

export async function verifyInstalledGuestFirewall(): Promise<GuestFirewallState> {
  return readGuestFirewallAttestation();
}
