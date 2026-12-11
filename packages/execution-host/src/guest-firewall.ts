import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const TOOL_DIRECTORIES = ['/usr/sbin', '/sbin', '/usr/bin', '/bin'];

/** Drops the boot firewall must have before a task is claimed or started. */
export const GUEST_FIREWALL_V4_DROPS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '100.64.0.0/10',
  '192.168.5.2',
] as const;

export const GUEST_FIREWALL_V6_DROPS = ['fe80::/10', 'fc00::/7'] as const;

export type GuestFirewallState = 'present' | 'missing' | 'unverified';

export interface FirewallCommandResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: { code?: string } | null;
}

function dropTokens(destination: string): string[] {
  if (destination.includes('/')) return [destination];
  return [destination, `${destination}/32`];
}

export function hasFirewallDrop(rules: string, destination: string): boolean {
  const wanted = new Set(dropTokens(destination));
  return rules.split('\n').some((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || !trimmed.includes('-j DROP')) return false;
    const parts = trimmed.split(/\s+/);
    const flag = parts.indexOf('-d');
    if (flag < 0) return false;
    return wanted.has(parts[flag + 1] ?? '');
  });
}

export function assessGuestFirewall(v4: string, v6: string): GuestFirewallState {
  const v4ok = GUEST_FIREWALL_V4_DROPS.every((destination) => hasFirewallDrop(v4, destination));
  const v6ok = GUEST_FIREWALL_V6_DROPS.every((destination) => hasFirewallDrop(v6, destination));
  return v4ok && v6ok ? 'present' : 'missing';
}

function unreadable(result: FirewallCommandResult): boolean {
  if (result.error) return true;
  return result.status !== 0;
}

export function classifyFirewallReads(
  v4: FirewallCommandResult,
  v6: FirewallCommandResult,
): GuestFirewallState {
  if (unreadable(v4) || unreadable(v6)) return 'unverified';
  return assessGuestFirewall(v4.stdout, v6.stdout);
}

function findTool(name: string): string | null {
  for (const dir of TOOL_DIRECTORIES) {
    const candidate = `${dir}/${name}`;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function runTool(bin: string): Promise<FirewallCommandResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(bin, ['-S'], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      resolve({ status: null, stdout, stderr, error: { code: error.code } });
    });
    child.on('close', (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

/** Read the host iptables rules. A missing binary or a non-zero exit is unverifiable. */
export async function verifyInstalledGuestFirewall(): Promise<GuestFirewallState> {
  const v4bin = findTool('iptables');
  const v6bin = findTool('ip6tables');
  if (!v4bin || !v6bin) return 'unverified';
  const [v4, v6] = await Promise.all([runTool(v4bin), runTool(v6bin)]);
  return classifyFirewallReads(v4, v6);
}
