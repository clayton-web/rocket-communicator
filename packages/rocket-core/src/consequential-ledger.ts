/**
 * Disposition of one intended operation.
 * The key is the canonical operation key from the owner writer.
 * The payload digest is stored and ignored.
 */

export const OPERATION_BLOCK_MS = 125_000;

export const EVIDENCE_KINDS = [
  'prepared',
  'approval',
  'ticket',
  'gate_dispatch',
  'released',
  'dispatched',
  'outcome_uncertain',
  'completed_verified',
] as const;

export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export type OperationDisposition = 'dispatched' | 'completed_verified' | 'outcome_uncertain';

export interface OperationEvidence {
  readonly operationKey: string;
  readonly actionId: string;
  readonly kind: EvidenceKind;
  /** Present on the row. Duplicate protection does not read it. */
  readonly digest: string | null;
  readonly recordedAtMs: number;
}

function mine(rows: readonly OperationEvidence[], operationKey: string): OperationEvidence[] {
  return rows.filter((row) => row.operationKey === operationKey);
}

/** Gate or ticket evidence is in flight until a terminal outcome is stored. */
export function dispositionForOperation(
  rows: readonly OperationEvidence[],
  operationKey: string,
  nowMs: number,
): OperationDisposition | null {
  const rowsForKey = mine(rows, operationKey);
  if (rowsForKey.length === 0) return null;
  if (rowsForKey.some((row) => row.kind === 'completed_verified')) return 'completed_verified';
  if (rowsForKey.some((row) => row.kind === 'outcome_uncertain')) return 'outcome_uncertain';
  if (rowsForKey.some((row) => row.kind === 'dispatched')) return 'dispatched';
  const released = rowsForKey.some((row) => row.kind === 'released');
  if (rowsForKey.some((row) => row.kind === 'ticket' || row.kind === 'gate_dispatch')) {
    return 'dispatched';
  }
  if (rowsForKey.some((row) => row.kind === 'approval') && !released) return 'dispatched';
  if (!released) {
    const prepared = rowsForKey.filter((row) => row.kind === 'prepared');
    const newest = prepared.reduce((max, row) => Math.max(max, row.recordedAtMs), 0);
    if (prepared.length > 0 && nowMs - newest < OPERATION_BLOCK_MS) return 'dispatched';
  }
  return null;
}

/**
 * What cancel or emergency stop should record.
 * Gate or ticket evidence becomes outcome_uncertain.
 * A stored dispatched, verified, or uncertain outcome is left alone.
 * Released is recorded only when the gate has not touched the action.
 */
export function planPreserve(
  rows: readonly OperationEvidence[],
  operationKey: string,
): { readonly outcome: 'outcome_uncertain' | 'released' | null; readonly actionId: string | null } {
  const rowsForKey = mine(rows, operationKey);
  const actionId = rowsForKey.find((row) => row.actionId.length > 0)?.actionId ?? null;
  if (rowsForKey.length === 0) return { outcome: null, actionId };
  if (
    rowsForKey.some(
      (row) =>
        row.kind === 'completed_verified' ||
        row.kind === 'outcome_uncertain' ||
        row.kind === 'dispatched',
    )
  ) {
    return { outcome: null, actionId };
  }
  if (rowsForKey.some((row) => row.kind === 'ticket' || row.kind === 'gate_dispatch')) {
    return { outcome: 'outcome_uncertain', actionId };
  }
  if (rowsForKey.some((row) => row.kind === 'released')) return { outcome: null, actionId };
  if (rowsForKey.some((row) => row.kind === 'prepared' || row.kind === 'approval')) {
    return { outcome: 'released', actionId };
  }
  return { outcome: null, actionId };
}
