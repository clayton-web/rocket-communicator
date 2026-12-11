import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RequestInitiator } from './classify-request.js';

const TRUSTED = new Set<RequestInitiator>(['navigation', 'form', 'link', 'email']);

/**
 * Playwright's trusted side, not a page header. A document navigation counts
 * only when the driver recorded it. Anything else, including a page script, is unknown.
 */
export function initiatorFromDriver(input: {
  readonly recorded: RequestInitiator | null;
  readonly isNavigationRequest: boolean;
  readonly resourceType: string;
}): RequestInitiator {
  if (input.resourceType === 'serviceworker') return 'service-worker';
  if (input.recorded === 'navigation') {
    if (input.isNavigationRequest && input.resourceType === 'document') return 'navigation';
    return 'unknown';
  }
  if (input.recorded === 'form' || input.recorded === 'link' || input.recorded === 'email') {
    return input.recorded;
  }
  return 'unknown';
}

function initiatorFile(runDir: string, method: string, url: string, body: Buffer): string {
  const key = createHash('sha256')
    .update(method.toUpperCase())
    .update('\n')
    .update(url)
    .update('\n')
    .update(body)
    .digest('hex');
  return path.join(runDir, 'control', 'live-initiators', key);
}

/** Written by the driver into control/, which the page cannot set on the request. */
export function writeLiveInitiator(
  runDir: string,
  method: string,
  url: string,
  body: Buffer,
  initiator: RequestInitiator,
): void {
  if (!TRUSTED.has(initiator)) return;
  const file = initiatorFile(runDir, method, url, body);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${initiator}\n`, { mode: 0o600 });
}

/** Single use. A missing or page-forged record is unknown. */
export function takeLiveInitiator(
  runDir: string,
  method: string,
  url: string,
  body: Buffer,
): RequestInitiator {
  const file = initiatorFile(runDir, method, url, body);
  try {
    const text = readFileSync(file, 'utf8').trim();
    unlinkSync(file);
    if (TRUSTED.has(text as RequestInitiator)) return text as RequestInitiator;
  } catch {
    // The page did not get a driver record.
  }
  return 'unknown';
}
