import type { DbClient } from '@aicaa/db';
import {
  ingestContactIntelligenceBatch,
  loadContactIntelligenceSnapshot,
  readContactIngestCursor,
  type ContactIngestBatch,
  type ContactIngestResult,
} from '@aicaa/db';
import {
  formatContactLookupAnswer,
  parseContactLookupQuery,
  resolveContactLookup,
  type ContactLookupResult,
} from '@aicaa/rocket-core';

export interface ContactLookupHandlerResult {
  readonly matched: boolean;
  readonly answer: string | null;
  readonly result: ContactLookupResult | null;
}

/**
 * Read-only conversational lookup. Loads organization-scoped rows and resolves
 * them with the pure rocket-core matcher. Does not write intelligence records.
 */
export async function lookupContactIntelligence(
  db: DbClient,
  organizationId: string,
  message: string,
): Promise<ContactLookupHandlerResult> {
  const query = parseContactLookupQuery(message);
  if (!query) {
    return { matched: false, answer: null, result: null };
  }
  const snapshot = await loadContactIntelligenceSnapshot(db, organizationId);
  const result = resolveContactLookup(snapshot, query);
  return {
    matched: true,
    answer: formatContactLookupAnswer(result),
    result,
  };
}

export async function ingestContactIntelligence(
  db: DbClient,
  batch: ContactIngestBatch,
): Promise<ContactIngestResult> {
  return ingestContactIntelligenceBatch(db, batch);
}

export async function contactIntelligenceIngestCursor(
  db: DbClient,
  organizationId: string,
  provider: string,
): Promise<string | null> {
  return readContactIngestCursor(db, organizationId, provider);
}
