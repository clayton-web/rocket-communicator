import type { DbClient } from '@aicaa/db';
import {
  formatContactLookupAnswer,
  parseContactLookupQuery,
  resolveContactLookup,
} from '@aicaa/rocket-core';

import { loadCoreIndex } from './core-db';

export async function answerContactIntelligenceAsk(
  db: DbClient,
  organizationId: string,
  message: string,
): Promise<string | null> {
  const query = parseContactLookupQuery(message);
  if (!query) return null;
  const runtime = await loadCoreIndex();
  const snapshot = await runtime.loadContactIntelligenceSnapshot(db, organizationId);
  return formatContactLookupAnswer(resolveContactLookup(snapshot, query));
}
