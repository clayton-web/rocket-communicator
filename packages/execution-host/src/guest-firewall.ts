import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Trust model: the worker runs as rocket and never executes iptables. Root
 * loads the checked-in ruleset, compares the live save to that file, and
 * writes /run/rocket/guest-firewall. rocket can read the marker and cannot
 * write it. The worker accepts it only when the owner is root, the mode is
 * not group- or world-writable, the boot id is the current boot, and the hash
 * is the hash of the authoritative files. /run is empty after reboot.
 * The worker unit, in a follow-up, will declare Requires= and After= on
 * rocket-guest-firewall.service.
 */
export const GUEST_FIREWALL_ATTESTATION = '/run/rocket/guest-firewall';

const here = path.dirname(fileURLToPath(import.meta.url));
const rulesDir = path.resolve(here, '../../../scripts/guest');

export function readAuthoritativeRuleset(dir = rulesDir): { v4: string; v6: string } {
  return {
    v4: readFileSync(path.join(dir, 'firewall.v4.rules'), 'utf8'),
    v6: readFileSync(path.join(dir, 'firewall.v6.rules'), 'utf8'),
  };
}

/** sha256 of the v4 file bytes followed by the v6 file bytes. */
export function rulesetHash(v4: string, v6: string): string {
  return createHash('sha256').update(v4).update(v6).digest('hex');
}

export function authoritativeRulesetHash(dir = rulesDir): string {
  const rules = readAuthoritativeRuleset(dir);
  return rulesetHash(rules.v4, rules.v6);
}

/** Drop save comments and zero counters so a live save can match the file. */
export function normalizeRuleset(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.replace(/\[[0-9]+:[0-9]+\]/g, '[0:0]').trimEnd())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
  return `${lines.join('\n')}\n`;
}

export function liveRulesMatch(live: string, authoritative: string): boolean {
  return normalizeRuleset(live) === normalizeRuleset(authoritative);
}

export type GuestFirewallState = 'present' | 'missing' | 'unverified';

export interface AttestationStat {
  readonly uid: number;
  readonly mode: number;
  readonly isSymbolicLink: boolean;
}

export function parseAttestation(text: string): { bootId: string; hash: string } | null {
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const space = trimmed.indexOf(' ');
    if (space < 0) return null;
    fields.set(trimmed.slice(0, space), trimmed.slice(space + 1));
  }
  const bootId = fields.get('boot-id') ?? '';
  const hash = fields.get('hash') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(bootId)) return null;
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  return { bootId, hash };
}

export function validateGuestFirewallAttestation(input: {
  readonly text: string | null;
  readonly stat: AttestationStat | null;
  readonly bootId: string;
  readonly expectedHash: string;
}): GuestFirewallState {
  if (!input.text || !input.stat) return 'missing';
  if (input.stat.isSymbolicLink || input.stat.uid !== 0) return 'unverified';
  if ((input.stat.mode & 0o022) !== 0) return 'unverified';
  const parsed = parseAttestation(input.text);
  if (!parsed) return 'unverified';
  if (parsed.bootId !== input.bootId.trim()) return 'missing';
  if (parsed.hash !== input.expectedHash) return 'missing';
  return 'present';
}

/** Read the root marker. This does not run iptables. */
export function readGuestFirewallAttestation(
  file = GUEST_FIREWALL_ATTESTATION,
  bootIdFile = '/proc/sys/kernel/random/boot_id',
  expectedHash = authoritativeRulesetHash(),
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
  return validateGuestFirewallAttestation({ text, stat, bootId, expectedHash });
}

export async function verifyInstalledGuestFirewall(): Promise<GuestFirewallState> {
  return readGuestFirewallAttestation();
}
