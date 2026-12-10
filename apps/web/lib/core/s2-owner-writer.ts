import { createHash, randomBytes } from 'node:crypto';

import type { DbClient } from '@aicaa/db';

import {
  actionUrlProblem,
  loadPreparedOwnerCopy,
  prepareS2OwnerAction,
  preparedActionDigest,
  rejectOwnerPreparation,
  type PreparedOwnerCopy,
} from '@/lib/core/s2-owner-store';

/**
 * Extra time after the 120s approval window before an unapproved prepare stops
 * blocking. Covers clock skew between the insert and a later check. An approval,
 * ticket, or gate row does not age out.
 */
export const UNAPPROVED_PREPARE_SKEW_MS = 5_000;

/** Every consequential method shares one class, so GET and POST are one operation. */
const METHOD_CLASS = 'consequential';

function canonicalHost(url: URL): string {
  const hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
  return url.port.length > 0 ? `${hostname}:${url.port}` : hostname;
}

function canonicalPath(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    path = pathname;
  }
  path = path.replace(/;[^/]*/g, '');
  path = path.replace(/\/+/g, '/');
  path = path.replace(/\s+$/g, '');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  path = path.replace(/\s+$/g, '');
  path = path.toLowerCase();
  if (!path.startsWith('/')) path = `/${path}`;
  return path.length === 0 ? '/' : path;
}

/**
 * The underlying intended operation. The payload digest, query, and fragment
 * are not part of the key. Host and path are canonical, and the method is a
 * class, so spelling differences cannot open a second prepare.
 */
export function intendedOperationKey(method: string, url: string): string {
  void method;
  const parsed = new URL(url);
  return createHash('sha256')
    .update(
      `S2-OPERATION-V2\n${METHOD_CLASS}\n${canonicalHost(parsed)}\n${canonicalPath(parsed.pathname)}`,
      'utf8',
    )
    .digest('hex');
}

export interface WritePreparedOwnerActionInput {
  readonly organizationId: string;
  readonly requestId: string;
  readonly method: string;
  readonly url: string;
  readonly bodySha256: string;
  readonly contentType: string;
  readonly cookieSha256: string;
  readonly cost: string;
  /** Recorded for attribution. Duplicate protection does not read it. */
  readonly slotId?: string;
}

export type PreparedWriteResult =
  | { ok: true; copy: PreparedOwnerCopy; created: boolean }
  | { ok: false; reason: 'operation-unresolved' | 'request-conflict' };

function newActionId(): string {
  // Same shape the S2 gate accepts: 16 hex characters.
  return randomBytes(8).toString('hex');
}

function newNonce(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Production writer. One action_prepared row per request. recorded_at is the
 * database clock: this function has no clock argument. A second attempt at the
 * same intended operation is refused while an earlier one is open, dispatched,
 * or outcome_uncertain, from any slot or a manual resubmission.
 */
export async function writePreparedOwnerAction(
  db: DbClient,
  input: WritePreparedOwnerActionInput,
): Promise<PreparedWriteResult> {
  const urlProblem = actionUrlProblem(input.url);
  if (urlProblem) await rejectOwnerPreparation(urlProblem);
  const operationKey = intendedOperationKey(input.method, input.url);
  const host = new URL(input.url).host;
  const digest = preparedActionDigest({
    method: input.method,
    url: input.url,
    host,
    bodySha256: input.bodySha256,
    contentType: input.contentType,
    cookieSha256: input.cookieSha256,
  });
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.organizationId}), hashtext(${operationKey}))`;
    const existing = await loadPreparedOwnerCopy(tx, input.organizationId, input.requestId);
    if (existing) {
      if (existing.digest === digest && existing.cost === input.cost) {
        return { ok: true as const, copy: existing, created: false };
      }
      return { ok: false as const, reason: 'request-conflict' };
    }
    const blocking = await tx.$queryRaw<Array<{ action_id: string }>>`
      SELECT p.action_id
      FROM core_action_event AS p
      WHERE p.organization_id = ${input.organizationId}
        AND p.kind = 'action_prepared'
        AND p.decision IS DISTINCT FROM ${input.requestId}
        AND p.approval_payload IS NOT NULL
        AND left(p.approval_payload, 1) = '{'
        AND (p.approval_payload::jsonb ->> 'operationKey') = ${operationKey}
        AND NOT EXISTS (
          SELECT 1 FROM core_action_event AS done
          WHERE done.organization_id = p.organization_id
            AND done.action_id = p.action_id
            AND done.kind = 'consequential_outcome'
            AND done.decision = 'completed_verified'
        )
        AND (
          EXISTS (
            SELECT 1 FROM core_action_event AS evidence
            WHERE evidence.organization_id = p.organization_id
              AND evidence.action_id = p.action_id
              AND (
                evidence.kind IN ('ticket_issued', 'ticket_consumed', 'gate_dispatch')
                OR (
                  evidence.kind = 'approval'
                  AND NOT EXISTS (
                    SELECT 1 FROM core_action_event AS released_approval
                    WHERE released_approval.organization_id = p.organization_id
                      AND released_approval.action_id = p.action_id
                      AND released_approval.kind = 'consequential_outcome'
                      AND released_approval.decision = 'released'
                  )
                )
              )
          )
          OR EXISTS (
            SELECT 1 FROM core_action_event AS open_outcome
            WHERE open_outcome.organization_id = p.organization_id
              AND open_outcome.action_id = p.action_id
              AND open_outcome.kind = 'consequential_outcome'
              AND open_outcome.decision IN ('dispatched', 'outcome_uncertain')
          )
          OR (
            NOT EXISTS (
              SELECT 1 FROM core_action_event AS released
              WHERE released.organization_id = p.organization_id
                AND released.action_id = p.action_id
                AND released.kind = 'consequential_outcome'
                AND released.decision = 'released'
            )
            AND p.recorded_at + interval '125 seconds' >= statement_timestamp()
          )
        )
      LIMIT 1
    `;
    if (blocking.length > 0) {
      return { ok: false as const, reason: 'operation-unresolved' };
    }
    const copy = await prepareS2OwnerAction(
      tx,
      {
        organizationId: input.organizationId,
        requestId: input.requestId,
        actionId: newActionId(),
        nonce: newNonce(),
        method: input.method,
        url: input.url,
        host,
        bodySha256: input.bodySha256,
        contentType: input.contentType,
        cookieSha256: input.cookieSha256,
        cost: input.cost,
        operationKey,
        slotId: input.slotId,
      },
      { join: true },
    );
    return { ok: true as const, copy, created: true };
  });
}
