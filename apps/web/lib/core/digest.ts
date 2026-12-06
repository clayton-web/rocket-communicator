import { createHash } from 'node:crypto';

/** Injected into rocket-core. The pure package does not hash or read the clock. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function nowMs(): number {
  return Date.now();
}
