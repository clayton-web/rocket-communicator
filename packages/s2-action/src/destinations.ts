import { existsSync, readFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';

const PRIVATE = new BlockList();
PRIVATE.addSubnet('0.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('169.254.0.0', 16, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addAddress('255.255.255.255', 'ipv4');
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE.addSubnet('192.0.0.0', 24, 'ipv4');
PRIVATE.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE.addSubnet('224.0.0.0', 4, 'ipv4');
PRIVATE.addSubnet('240.0.0.0', 4, 'ipv4');
PRIVATE.addAddress('::', 'ipv6');
PRIVATE.addSubnet('::', 96, 'ipv6');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');
PRIVATE.addSubnet('ff00::', 8, 'ipv6');
PRIVATE.addSubnet('2001::', 32, 'ipv6');
PRIVATE.addSubnet('2002::', 16, 'ipv6');
PRIVATE.addSubnet('64:ff9b::', 96, 'ipv6');

export interface AddressPolicy {
  readonly gateways?: readonly string[];
  readonly macLanCidrs?: readonly string[];
  readonly prohibitedIps?: readonly string[];
}

export type AddressProblem = 'private-destination' | 'host-gateway' | 'mac-lan' | 'prohibited-ip';

const LOCAL_NAMES = new Set(['localhost', 'localhost.localdomain']);

export function normalizeIp(value: string): { ip: string; family: 'ipv4' | 'ipv6' } | null {
  let bare = value
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  const dotted = /^::ffff:(?:0:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(bare);
  if (dotted?.[1]) bare = dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(bare);
  if (hex?.[1] && hex[2]) {
    const high = Number.parseInt(hex[1], 16);
    const low = Number.parseInt(hex[2], 16);
    bare = `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  }
  const family = isIP(bare);
  if (family === 4) return { ip: bare, family: 'ipv4' };
  if (family === 6) return { ip: bare, family: 'ipv6' };
  return null;
}

export function isLocalName(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, '');
  return LOCAL_NAMES.has(normalized) || normalized.endsWith('.localhost');
}

/** Private, link-local, loopback, and unique-local addresses, including 169.254.169.254. */
export function isPrivateAddress(value: string): boolean {
  const parsed = normalizeIp(value);
  if (!parsed) return false;
  return PRIVATE.check(parsed.ip, parsed.family);
}

export function addressProblem(value: string, policy: AddressPolicy = {}): AddressProblem | null {
  const parsed = normalizeIp(value);
  if (!parsed) return null;
  if (matchesIp(parsed.ip, policy.prohibitedIps ?? [])) return 'prohibited-ip';
  if (matchesIp(parsed.ip, policy.gateways ?? [])) return 'host-gateway';
  if (inCidrs(parsed, policy.macLanCidrs ?? [])) return 'mac-lan';
  if (PRIVATE.check(parsed.ip, parsed.family)) return 'private-destination';
  return null;
}

function matchesIp(ip: string, list: readonly string[]): boolean {
  return list.some((entry) => {
    const candidate = normalizeIp(entry);
    return candidate !== null && candidate.ip === ip;
  });
}

function inCidrs(
  parsed: { ip: string; family: 'ipv4' | 'ipv6' },
  cidrs: readonly string[],
): boolean {
  if (cidrs.length === 0) return false;
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [base, bitsText] = cidr.split('/');
    const network = base ? normalizeIp(base) : null;
    const bits = Number(bitsText);
    if (!network || !Number.isInteger(bits)) continue;
    list.addSubnet(network.ip, bits, network.family);
  }
  return list.check(parsed.ip, parsed.family);
}

/**
 * Guest file written by the Lima rootfs build. Empty values deny nothing extra.
 * Lines are `gateway <ip>` and `mac-lan <cidr>`.
 */
export const DEFAULT_NETWORK_DENY = '/etc/rocket/network-deny';

/** Load the guest deny file. A missing file adds no extra gateways or LAN prefixes. */
export function loadNetworkDeny(file = DEFAULT_NETWORK_DENY): {
  gateways: string[];
  macLanCidrs: string[];
} {
  if (!existsSync(file)) return { gateways: [], macLanCidrs: [] };
  return parseNetworkDeny(readFileSync(file, 'utf8'));
}

export function parseNetworkDeny(text: string): { gateways: string[]; macLanCidrs: string[] } {
  const gateways: string[] = [];
  const macLanCidrs: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const [kind, value] = trimmed.split(/\s+/, 2);
    if (!value) continue;
    if (kind === 'gateway') gateways.push(value);
    if (kind === 'mac-lan') macLanCidrs.push(value);
  }
  return { gateways, macLanCidrs };
}
