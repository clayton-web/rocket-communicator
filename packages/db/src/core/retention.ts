/**
 * Provisional 90-day raw conversation retention (Director rulings pt3u item 3 and
 * pt5u items 1-2). Raw conversation text lives in two places: the owner's message
 * in the step6.readonly queue row's turns, and the step6_answer audit note.
 * Core request, execution and usage rows hold no raw text (ADR-020) and are kept.
 *
 * Holds and purges go through SQL functions in migration
 * 20261215120000_core_retention_hold, so the TypeScript calls and the operator
 * runbook (GOVERNANCE_AND_SECURITY section 5) share one implementation. Each call
 * writes one append-only core_audit_event row with actor_kind 'operator'.
 */
import { createHash } from 'node:crypto';
import { CONVERSATION_RETENTION_DAYS, conversationRetentionCutoff } from '@aicaa/rocket-core';
import type { DbClient } from '../client/create-prisma-client.js';
import { notFound } from '../errors/persistence-errors.js';
import type { CoreDb } from './core-repository.js';

export const CONVERSATION_HOLD_REASONS = ['legal', 'professional'] as const;
export type ConversationHoldReason = (typeof CONVERSATION_HOLD_REASONS)[number];

/** Every redacted step6_answer note starts with this, followed by the purge run's event id. */
export const REDACTED_ANSWER_PREFIX = '[redacted: conversation retention';

export function redactedAnswerNote(purgeEventId: string): string {
  return `${REDACTED_ANSWER_PREFIX} ${purgeEventId}]`;
}

function checkActor(actor: string): void {
  if (actor.trim().length === 0 || actor.length > 64) {
    throw new Error('A retention action needs an actor of 1 to 64 characters.');
  }
}

/**
 * Keep one request's raw text past the retention period. Placing a hold again
 * after a release reopens it. The request must exist in the organization.
 * Returns the id of the 'retention_hold_placed' audit event.
 */
export async function placeConversationHold(
  db: CoreDb,
  input: {
    organizationId: string;
    requestId: string;
    reason: ConversationHoldReason;
    placedBy: string;
  },
): Promise<{ auditEventId: string }> {
  if (!CONVERSATION_HOLD_REASONS.includes(input.reason)) {
    throw new Error('Unknown conversation hold reason.');
  }
  checkActor(input.placedBy);
  const request = await db.coreRequest.findFirst({
    where: { id: input.requestId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!request) throw notFound('Core request was not found in this organization.');
  const rows = await db.$queryRawUnsafe<Array<{ id: string }>>(
    'SELECT "core_place_retention_hold"($1, $2, $3, $4) AS "id"',
    input.organizationId,
    input.requestId,
    input.reason,
    input.placedBy,
  );
  return { auditEventId: String(rows[0]?.id) };
}

/**
 * End a hold. The row stays, with released_at and released_by, and a
 * 'retention_hold_released' audit event is written. Nothing is deleted.
 */
export async function releaseConversationHold(
  db: CoreDb,
  input: { organizationId: string; requestId: string; releasedBy: string },
): Promise<{ released: boolean; auditEventId: string | null }> {
  checkActor(input.releasedBy);
  const rows = await db.$queryRawUnsafe<Array<{ id: string | null }>>(
    'SELECT "core_release_retention_hold"($1, $2, $3) AS "id"',
    input.organizationId,
    input.requestId,
    input.releasedBy,
  );
  const id = rows[0]?.id ?? null;
  return { released: id !== null, auditEventId: id };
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

export interface ConversationPurgeResult {
  auditEventId: string;
  queueRowsRedacted: number;
  answersRedacted: number;
  requestIdsSha256: string;
  /** Server time of the run; also the event's recorded_at. */
  ranAt: Date;
  cutoff: Date;
}

/**
 * Redact raw conversation text of one organization's finished, unheld requests
 * created before the 90-day cutoff. The run time and cutoff come from the
 * database server clock; no caller time is accepted, so a run cannot be
 * backdated (PR #77 review F3). The run takes the organization's retention lock,
 * so it is serialized with hold placement and release (F2). Only execution_task_queue.turns and the
 * step6_answer note change; no row is deleted. Rows a worker still owns are
 * skipped. Each run, including one that redacts nothing, writes one
 * 'conversation_text_purged' audit event with the actor, cutoff, counts and a
 * sha256 of the affected request ids. Idempotent and batch-limited (500).
 * The daily pg_cron job (enabled only at activation) calls
 * core_purge_all_expired_conversation_text; see packages/db/sql/activation.
 */
export async function purgeExpiredConversationText(
  db: DbClient,
  input: { organizationId: string; ranBy: string; limit?: number },
): Promise<ConversationPurgeResult> {
  checkActor(input.ranBy);
  const rows = await db.$queryRawUnsafe<
    Array<{
      audit_event_id: string;
      queue_rows_redacted: number;
      answers_redacted: number;
      request_ids_sha256: string;
      run_at: Date;
      cutoff: string;
    }>
  >(
    'SELECT * FROM "core_purge_expired_conversation_text"($1, $2, $3::integer)',
    input.organizationId,
    input.ranBy,
    input.limit ?? 500,
  );
  const row = rows[0];
  if (!row) throw new Error('The purge returned no result.');
  return {
    auditEventId: row.audit_event_id,
    queueRowsRedacted: Number(row.queue_rows_redacted),
    answersRedacted: Number(row.answers_redacted),
    requestIdsSha256: row.request_ids_sha256,
    ranAt: new Date(row.run_at),
    cutoff: new Date(row.cutoff),
  };
}

/**
 * F4: the direct context sources of each request, the same rule the purge applies:
 * conversationRequestIds in core_execution.context_refs, or the parent for older
 * follow-ups whose executions carry no such list.
 */
async function contextSources(
  db: DbClient,
  organizationId: string,
  requests: ReadonlyArray<{ id: string; parentId: string | null }>,
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (requests.length === 0) return result;
  const executions = await db.coreExecution.findMany({
    where: { organizationId, requestId: { in: requests.map((request) => request.id) } },
    select: { requestId: true, contextRefs: true },
  });
  const listed = new Map<string, Set<string>>();
  for (const execution of executions) {
    const refs = execution.contextRefs as { conversationRequestIds?: unknown } | null;
    if (!refs || !Array.isArray(refs.conversationRequestIds)) continue;
    const set = listed.get(execution.requestId) ?? new Set<string>();
    for (const id of refs.conversationRequestIds) if (typeof id === 'string') set.add(id);
    listed.set(execution.requestId, set);
  }
  for (const request of requests) {
    const own = listed.get(request.id);
    if (own) result.set(request.id, [...own]);
    else if (request.parentId) result.set(request.id, [request.parentId]);
  }
  return result;
}

/**
 * F1: purge every organization, repeating each until nothing is left (at most 20
 * runs per organization). This is the call the daily pg_cron job makes.
 */
export async function purgeAllExpiredConversationText(
  db: DbClient,
  input: { ranBy: string },
): Promise<
  Array<{
    organizationId: string;
    runs: number;
    queueRowsRedacted: number;
    answersRedacted: number;
  }>
> {
  checkActor(input.ranBy);
  const rows = await db.$queryRawUnsafe<
    Array<{
      organization_id: string;
      runs: number;
      queue_rows_redacted: number;
      answers_redacted: number;
    }>
  >('SELECT * FROM "core_purge_all_expired_conversation_text"($1)', input.ranBy);
  return rows.map((row) => ({
    organizationId: row.organization_id,
    runs: Number(row.runs),
    queueRowsRedacted: Number(row.queue_rows_redacted),
    answersRedacted: Number(row.answers_redacted),
  }));
}

export function requestIdsSha256(requestIds: Iterable<string>): string {
  const sorted = [...new Set(requestIds)].sort();
  return createHash('sha256').update(sorted.join(','), 'utf8').digest('hex');
}

/**
 * Re-derive a purge run from the rows it marked and compare with its audit
 * event: counts, request-id hash, and for every affected request that it still
 * exists, was finished, was older than the cutoff, and had no hold active at
 * the server-recorded time of the run. The cutoff must equal the run time minus
 * the retention period.
 */
export async function verifyConversationPurge(
  db: DbClient,
  input: { organizationId: string; auditEventId: string },
): Promise<{ ok: boolean; problems: string[]; requestIds: string[] }> {
  const problems: string[] = [];
  const event = await db.coreAuditEvent.findFirst({
    where: {
      id: input.auditEventId,
      organizationId: input.organizationId,
      action: 'conversation_text_purged',
    },
  });
  if (!event) return { ok: false, problems: ['purge event not found'], requestIds: [] };
  let note: Record<string, unknown>;
  try {
    note = JSON.parse(event.note) as Record<string, unknown>;
  } catch {
    return { ok: false, problems: ['purge event note is not JSON'], requestIds: [] };
  }
  const answers = await db.coreAuditEvent.findMany({
    where: {
      organizationId: input.organizationId,
      action: 'step6_answer',
      note: redactedAnswerNote(event.id),
    },
    select: { requestId: true },
  });
  const queue = await db.$queryRawUnsafe<Array<{ task_id: string }>>(
    `SELECT "task_id" FROM "execution_task_queue"
     WHERE "organization_id" = $1
       AND "turns" = jsonb_build_array(jsonb_build_object('retentionPurge', $2::text))`,
    input.organizationId,
    event.id,
  );
  if (note.answersRedacted !== answers.length) problems.push('answer count differs');
  if (note.queueRowsRedacted !== queue.length) problems.push('queue row count differs');
  if (note.retentionDays !== CONVERSATION_RETENTION_DAYS) problems.push('retention period differs');
  const ids = [
    ...new Set([...answers.map((row) => row.requestId ?? ''), ...queue.map((row) => row.task_id)]),
  ].sort();
  if (note.requestCount !== ids.length) problems.push('request count differs');
  if (note.requestIdsSha256 !== requestIdsSha256(ids)) problems.push('request id hash differs');
  const cutoff = new Date(String(note.cutoff));
  if (Number.isNaN(cutoff.getTime())) problems.push('cutoff is not a time');
  // The cutoff is derived from the server run time, which is the event's recorded_at.
  else if (cutoff.getTime() !== conversationRetentionCutoff(event.recordedAt).getTime()) {
    problems.push('cutoff does not match the run time');
  }
  const requests = await db.coreRequest.findMany({
    where: { organizationId: input.organizationId, id: { in: ids } },
    select: { id: true, status: true, createdAt: true, parentId: true },
  });
  if (requests.length !== ids.length) problems.push('an affected request is missing');
  const sources = await contextSources(db, input.organizationId, requests);
  const sourceIds = [...new Set([...sources.values()].flat())];
  const sourceRows = sourceIds.length
    ? await db.coreRequest.findMany({
        where: { organizationId: input.organizationId, id: { in: sourceIds } },
        select: { id: true, createdAt: true },
      })
    : [];
  const sourceCreated = new Map(sourceRows.map((row) => [row.id, row.createdAt]));
  for (const request of requests) {
    // F4: text that copies a source expires with its oldest direct source.
    let effective = request.createdAt;
    for (const id of sources.get(request.id) ?? []) {
      const created = sourceCreated.get(id);
      if (created && created < effective) effective = created;
    }
    if (!(effective < cutoff)) problems.push(`${request.id} is newer than the cutoff`);
    if (['pending', 'running', 'awaiting_approval'].includes(request.status)) {
      problems.push(`${request.id} is active`);
    }
  }
  const holds = await db.coreRetentionHold.findMany({
    where: {
      organizationId: input.organizationId,
      requestId: { in: [...new Set([...ids, ...sourceIds])] },
      // Server times, taken under the same lock as the run: a hold placed
      // after the run (even within the same millisecond) does not count.
      placedAt: { lt: event.recordedAt },
      OR: [{ releasedAt: null }, { releasedAt: { gt: event.recordedAt } }],
    },
    select: { requestId: true },
  });
  const heldAtRun = new Set(holds.map((hold) => hold.requestId));
  for (const id of ids) {
    if (heldAtRun.has(id)) problems.push(`${id} was on hold`);
    else if ((sources.get(id) ?? []).some((source) => heldAtRun.has(source))) {
      problems.push(`${id} copies text that was on hold`);
    }
  }
  return { ok: problems.length === 0, problems, requestIds: ids };
}
