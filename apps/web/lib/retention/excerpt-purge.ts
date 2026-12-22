import 'server-only';
import type { DbClient } from '@aicaa/db';
import { loadDbRuntime } from '@/lib/db/runtime-db';

export const EXCERPT_PURGE_INVOCATION_LIMIT = 200;

/**
 * Best-effort bounded excerpt purge for existing request paths.
 * Retention must not fail Gmail sync or Email Intelligence review.
 */
export async function enforceExcerptRetention(db: DbClient, now: string): Promise<void> {
  try {
    const runtime = await loadDbRuntime();
    await runtime.purgeExpiredTemporaryCommunicationExcerpts(db, {
      now,
      limit: EXCERPT_PURGE_INVOCATION_LIMIT,
    });
  } catch {
    // Purge is retried on the next poll, Owner sync, or review-list request.
  }
}
