import type { DbClient } from '@aicaa/db';
import { conversationTextRetained } from '@aicaa/rocket-core';

import { ownerMessageFrom, turnKindOf } from './ask';
import { STEP6_CONVERSATION_CAPABILITY } from './step6-queue';

/**
 * Owner conversation list for previous-thread selection. Threads are parent-linked
 * Core requests; there is no separate conversation table. The list is scoped to the
 * signed-in owner's organization and actor. Cancel turns stay in the chain so the
 * returned request id is the newest row a conversation read can start from.
 */

export const CONVERSATION_LIST_MAX = 30;
export const CONVERSATION_LIST_SCAN = 2_000;
const PREVIEW_CHARS = 80;

export interface ConversationSummary {
  /** Newest request of the thread. Pass this to GET /api/v1/core/conversation. */
  requestId: string;
  updatedAt: string;
  preview: string | null;
  textRetained: boolean;
}

export interface ConversationList {
  items: ConversationSummary[];
}

interface ListRecord {
  id: string;
  actorId: string;
  status: string;
  workflowId: string;
  derivedDescription: string;
  parentId: string | null;
  createdAt: Date;
}

function clipPreview(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed.length > PREVIEW_CHARS ? `${trimmed.slice(0, PREVIEW_CHARS)}…` : trimmed;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function queuedPrompts(
  db: DbClient,
  organizationId: string,
  requestIds: readonly string[],
): Promise<Map<string, string>> {
  const prompts = new Map<string, string>();
  if (requestIds.length === 0) return prompts;
  const rows = await db.$queryRawUnsafe<Array<{ task_id: string; turns: unknown }>>(
    `
    SELECT "task_id", "turns" FROM "execution_task_queue"
    WHERE "organization_id" = $1
      AND "control" IS NULL
      AND "task_id" IN (SELECT jsonb_array_elements_text($2::jsonb))
    `,
    organizationId,
    JSON.stringify(requestIds),
  );
  for (const row of rows) {
    const turns = typeof row.turns === 'string' ? safeJson(row.turns) : row.turns;
    const first = Array.isArray(turns) ? (turns[0] as unknown) : null;
    const signals =
      first && typeof first === 'object' ? (first as { signals?: unknown }).signals : null;
    const domText =
      signals && typeof signals === 'object' ? (signals as { domText?: unknown }).domText : null;
    if (typeof domText === 'string') prompts.set(row.task_id, domText);
  }
  return prompts;
}

async function heldRequestIds(
  db: DbClient,
  organizationId: string,
  requestIds: readonly string[],
): Promise<Set<string>> {
  if (requestIds.length === 0) return new Set();
  const rows = await db.coreRetentionHold.findMany({
    where: { organizationId, requestId: { in: [...requestIds] }, releasedAt: null },
    select: { requestId: true },
  });
  return new Set(rows.map((row) => row.requestId));
}

function walkPreview(head: ListRecord, byId: Map<string, ListRecord>): ListRecord | null {
  let current: ListRecord | undefined = head;
  for (let step = 0; current && step < 40; step += 1) {
    const kind = turnKindOf(current);
    if ((kind === 'ask' || kind === 'objective') && current.status !== 'cancelled') {
      return current;
    }
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}

/**
 * Recent conversation threads for this owner, newest first. Other actors in the
 * same organization, and the same actor id in another organization, are omitted.
 */
export async function listOwnerConversations(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  limit = CONVERSATION_LIST_MAX,
): Promise<ConversationList> {
  const take = Math.min(Math.max(Math.trunc(limit), 1), CONVERSATION_LIST_MAX);
  const rows = (await db.coreRequest.findMany({
    where: {
      organizationId: owner.organizationId,
      actorId: owner.actorId,
      workflowId: { in: [STEP6_CONVERSATION_CAPABILITY, 'cancel'] },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: CONVERSATION_LIST_SCAN,
    select: {
      id: true,
      actorId: true,
      status: true,
      workflowId: true,
      derivedDescription: true,
      parentId: true,
      createdAt: true,
    },
  })) as ListRecord[];

  const byId = new Map(rows.map((row) => [row.id, row]));
  const parents = new Set(
    rows.map((row) => row.parentId).filter((id): id is string => Boolean(id)),
  );
  const heads = rows.filter((row) => !parents.has(row.id)).slice(0, take);

  const previewRows = heads
    .map((head) => walkPreview(head, byId))
    .filter((row): row is ListRecord => row !== null);
  const previewIds = previewRows.map((row) => row.id);
  const now = new Date();
  const [prompts, held] = await Promise.all([
    queuedPrompts(db, owner.organizationId, previewIds),
    heldRequestIds(db, owner.organizationId, previewIds),
  ]);

  return {
    items: heads.map((head) => {
      const source = walkPreview(head, byId);
      const retained = source ? conversationTextRetained(source, held.has(source.id), now) : true;
      const message =
        retained && source
          ? ownerMessageFrom(prompts.get(source.id) ?? null, source.derivedDescription)
          : null;
      return {
        requestId: head.id,
        updatedAt: head.createdAt.toISOString(),
        preview: message ? clipPreview(message) : null,
        textRetained: retained,
      };
    }),
  };
}
