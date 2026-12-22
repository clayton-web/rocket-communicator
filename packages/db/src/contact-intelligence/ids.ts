import { createHash } from 'node:crypto';

/** Deterministic varchar(64) id from a stable ingest key. */
export function contactIntelligenceId(prefix: string, organizationId: string, key: string): string {
  const digest = createHash('sha256').update(`${organizationId}\n${key}`, 'utf8').digest('hex');
  return `${prefix}_${digest.slice(0, 32)}`;
}
