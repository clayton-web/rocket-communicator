/**
 * Provisional 90-day raw conversation retention (Director ruling pt3u item 3).
 * Raw conversation text lives in two places: the owner's message in the
 * step6.readonly queue row's turns, and the step6_answer audit note.
 * Core request, execution and usage rows hold no raw text (ADR-020) and are kept.
 */
import { CONVERSATION_ACTIVE_STATUSES, conversationRetentionCutoff } from '@aicaa/rocket-core';
import type { DbClient } from '../client/create-prisma-client.js';
import { notFound } from '../errors/persistence-errors.js';
import type { CoreDb } from './core-repository.js';

export const CONVERSATION_HOLD_REASONS = ['legal', 'professional'] as const;
export type ConversationHoldReason = (typeof CONVERSATION_HOLD_REASONS)[number];

/** Replaces a redacted step6_answer note. Not conversation text. */
export const REDACTED_ANSWER_NOTE = '[redacted: conversation retention]';

const PURGE_BATCH_MAX = 500;

/**
 * Keep one request's raw text past the retention period. Placing a hold again
 * after a release reopens it. The request must exist in the organization.
 */
export async function placeConversationHold(
  db: CoreDb,
  input: {
    organizationId: string;
    requestId: string;
    reason: ConversationHoldReason;
    placedBy: string;
    now: Date;
  },
) {
  if (!CONVERSATION_HOLD_REASONS.includes(input.reason)) {
    throw new Error('Unknown conversation hold reason.');
  }
  const request = await db.coreRequest.findFirst({
    where: { id: input.requestId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!request) throw notFound('Core request was not found in this organization.');
  return db.coreRetentionHold.upsert({
    where: {
      organizationId_requestId: {
        organizationId: input.organizationId,
        requestId: input.requestId,
      },
    },
    create: {
      organizationId: input.organizationId,
      requestId: input.requestId,
      reason: input.reason,
      placedBy: input.placedBy,
      placedAt: input.now,
    },
    update: {
      reason: input.reason,
      placedBy: input.placedBy,
      placedAt: input.now,
      releasedAt: null,
      releasedBy: null,
    },
  });
}

/** End a hold. The row stays as the record that a hold existed. */
export async function releaseConversationHold(
  db: CoreDb,
  input: { organizationId: string; requestId: string; releasedBy: string; now: Date },
): Promise<{ released: boolean }> {
  const result = await db.coreRetentionHold.updateMany({
    where: {
      organizationId: input.organizationId,
      requestId: input.requestId,
      releasedAt: null,
    },
    data: { releasedAt: input.now, releasedBy: input.releasedBy },
  });
  return { released: result.count > 0 };
}

/** Request ids in the organization with an active hold. */
export async function heldConversationRequestIds(
  db: CoreDb,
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

/**
 * Redact raw conversation text of finished requests created before the
 * retention cutoff and not on hold. Queue turns become an empty array and the
 * step6_answer note becomes REDACTED_ANSWER_NOTE. Active requests, held
 * requests and queue rows a worker still owns are left alone. Idempotent; run
 * it again until both counts are zero. Nothing schedules it yet.
 */
export async function purgeExpiredConversationText(
  db: DbClient,
  input: { now: Date; organizationId?: string; limit?: number },
): Promise<{ queueRowsRedacted: number; answersRedacted: number; cutoff: Date }> {
  const cutoff = conversationRetentionCutoff(input.now);
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? PURGE_BATCH_MAX), 1), PURGE_BATCH_MAX);
  const active = JSON.stringify([...CONVERSATION_ACTIVE_STATUSES]);
  const organizationId = input.organizationId ?? null;
  const expired = `
      SELECT r."id", r."organization_id" FROM "core_request" AS r
      WHERE r."created_at" < $1::timestamptz
        AND r."status" NOT IN (SELECT jsonb_array_elements_text($2::jsonb))
        AND ($3::varchar IS NULL OR r."organization_id" = $3::varchar)
        AND NOT EXISTS (
          SELECT 1 FROM "core_retention_hold" AS h
          WHERE h."organization_id" = r."organization_id"
            AND h."request_id" = r."id"
            AND h."released_at" IS NULL
        )`;
  return db.$transaction(async (tx) => {
    const queueRowsRedacted = await tx.$executeRawUnsafe(
      `
      UPDATE "execution_task_queue" SET "turns" = '[]'::jsonb, "updated_at" = $5::timestamptz
      WHERE "id" IN (
        SELECT q."id" FROM "execution_task_queue" AS q
        JOIN (${expired}) AS e ON e."id" = q."task_id" AND e."organization_id" = q."organization_id"
        WHERE q."capability_id" = 'step6.readonly'
          AND q."control" IS NULL
          AND q."status" NOT IN ('queued', 'leased', 'running')
          AND q."turns" <> '[]'::jsonb
        LIMIT $4
      )`,
      cutoff.toISOString(),
      active,
      organizationId,
      limit,
      input.now.toISOString(),
    );
    const answersRedacted = await tx.$executeRawUnsafe(
      `
      UPDATE "core_audit_event" SET "note" = $5
      WHERE "id" IN (
        SELECT a."id" FROM "core_audit_event" AS a
        JOIN (${expired}) AS e ON e."id" = a."request_id" AND e."organization_id" = a."organization_id"
        WHERE a."action" = 'step6_answer' AND a."note" <> $5
        LIMIT $4
      )`,
      cutoff.toISOString(),
      active,
      organizationId,
      limit,
      REDACTED_ANSWER_NOTE,
    );
    return { queueRowsRedacted, answersRedacted, cutoff };
  });
}
