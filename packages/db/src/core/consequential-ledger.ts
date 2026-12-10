import type { EvidenceKind, OperationEvidence } from '@aicaa/rocket-core';

import type { DbClient } from '../client/create-prisma-client.js';

const HEX64 = /^[0-9a-f]{64}$/;

function operationKeyFromPayload(payload: string | null): string | null {
  if (!payload || !payload.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(payload) as { operationKey?: unknown };
    if (typeof parsed.operationKey !== 'string' || !HEX64.test(parsed.operationKey)) return null;
    return parsed.operationKey;
  } catch {
    return null;
  }
}

function evidenceKind(kind: string, decision: string | null): EvidenceKind | null {
  if (kind === 'action_prepared') return 'prepared';
  if (kind === 'approval') return 'approval';
  if (kind === 'ticket_issued' || kind === 'ticket_consumed') return 'ticket';
  if (kind === 'gate_dispatch') return 'gate_dispatch';
  if (kind !== 'consequential_outcome') return null;
  if (
    decision === 'released' ||
    decision === 'dispatched' ||
    decision === 'outcome_uncertain' ||
    decision === 'completed_verified'
  ) {
    return decision;
  }
  return null;
}

interface LedgerSqlRow {
  action_id: string;
  approval_payload: string | null;
  kind: string;
  decision: string | null;
  digest: string | null;
  recorded_at: Date;
}

/**
 * Every consequential row for an operation, keyed by the prepared row's
 * operationKey. The payload digest is returned and is not the key.
 */
export async function loadOperationEvidence(
  db: DbClient,
  organizationId: string,
): Promise<OperationEvidence[]> {
  const rows = await db.$queryRawUnsafe<LedgerSqlRow[]>(
    `
      SELECT
        e.action_id,
        p.approval_payload,
        e.kind,
        e.decision,
        e.digest,
        e.recorded_at
      FROM core_action_event AS e
      JOIN core_action_event AS p
        ON p.organization_id = e.organization_id
       AND p.action_id = e.action_id
       AND p.kind = 'action_prepared'
      WHERE e.organization_id = $1
        AND p.approval_payload IS NOT NULL
        AND left(p.approval_payload, 1) = '{'
    `,
    organizationId,
  );
  const evidence: OperationEvidence[] = [];
  for (const row of rows) {
    const operationKey = operationKeyFromPayload(row.approval_payload);
    const kind = evidenceKind(row.kind, row.decision);
    if (!operationKey || !kind) continue;
    const recordedAt =
      row.recorded_at instanceof Date ? row.recorded_at : new Date(row.recorded_at);
    evidence.push({
      operationKey,
      actionId: row.action_id,
      kind,
      digest: row.digest,
      recordedAtMs: recordedAt.getTime(),
    });
  }
  return evidence;
}
