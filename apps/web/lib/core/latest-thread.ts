import 'server-only';
import type { DbClient } from '@aicaa/db';
import { getDb } from '@/lib/db/server';
import { isCoreEnabled } from './flag';
import { STEP6_CONVERSATION_CAPABILITY } from './step6-queue';

/**
 * The owner's latest thread, read on the server for the /core page (Option A of the
 * latest-thread proposal, Dec 15, 2026). No API or contract change: the page passes the
 * request id to the chat, which opens the thread with the existing conversation read.
 *
 * "Latest" is the owner's most recently created conversation turn. The lookup is scoped to
 * the owner's organization AND actor, as the state and conversation reads are. Cancel turns
 * are bookkeeping and are skipped; a cancelled turn is kept, because the history walk
 * follows parent links through it. After "New conversation", the next message is a new root
 * with no parent, which is then the newest row, so it becomes the latest thread.
 */
export async function findLatestOwnerThreadRequest(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
): Promise<string | null> {
  const row = await db.coreRequest.findFirst({
    where: {
      organizationId: owner.organizationId,
      actorId: owner.actorId,
      workflowId: STEP6_CONVERSATION_CAPABILITY,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  return row?.id ?? null;
}

export type LatestThreadLookup =
  { known: true; requestId: string | null } | { known: false; requestId: null };

/**
 * Page-level lookup. Never throws: when Core is off, or the database cannot be read, the
 * result is "unknown" and the chat falls back to the thread this browser remembers.
 */
export async function readLatestOwnerThreadForPage(owner: {
  organizationId: string;
  actorId: string;
}): Promise<LatestThreadLookup> {
  if (!isCoreEnabled()) return { known: false, requestId: null };
  try {
    const db = await getDb();
    return { known: true, requestId: await findLatestOwnerThreadRequest(db, owner) };
  } catch {
    return { known: false, requestId: null };
  }
}
