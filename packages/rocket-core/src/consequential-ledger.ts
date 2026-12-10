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

function byAction(rows: readonly OperationEvidence[]): Map<string, OperationEvidence[]> {
  const grouped = new Map<string, OperationEvidence[]>();
  for (const row of rows) {
    const current = grouped.get(row.actionId);
    if (current) current.push(row);
    else grouped.set(row.actionId, [row]);
  }
  return grouped;
}

function hasKind(rows: readonly OperationEvidence[], kind: EvidenceKind): boolean {
  return rows.some((row) => row.kind === kind);
}

/** A consequential outcome already stored for this action. Released does not cover another action. */
function actionHasOutcome(rows: readonly OperationEvidence[]): boolean {
  return rows.some(
    (row) =>
      row.kind === 'released' ||
      row.kind === 'dispatched' ||
      row.kind === 'outcome_uncertain' ||
      row.kind === 'completed_verified',
  );
}

/**
 * One action blocks the operation. A released action does not release its
 * successors: a later prepare or approval of the same key still blocks.
 */
function actionBlocks(
  rows: readonly OperationEvidence[],
  nowMs: number,
): OperationDisposition | null {
  const released = hasKind(rows, 'released');
  if (hasKind(rows, 'outcome_uncertain')) return 'outcome_uncertain';
  if (hasKind(rows, 'completed_verified')) return 'completed_verified';
  if (hasKind(rows, 'dispatched')) return 'dispatched';
  if ((hasKind(rows, 'ticket') || hasKind(rows, 'gate_dispatch')) && !released) {
    return 'dispatched';
  }
  if (hasKind(rows, 'approval') && !released) return 'dispatched';
  if (!released && hasKind(rows, 'prepared')) {
    const newest = rows.reduce(
      (max, row) => (row.kind === 'prepared' ? Math.max(max, row.recordedAtMs) : max),
      0,
    );
    if (nowMs - newest < OPERATION_BLOCK_MS) return 'dispatched';
  }
  return null;
}

/** Gate or ticket evidence is in flight until that action has an outcome. */
export function dispositionForOperation(
  rows: readonly OperationEvidence[],
  operationKey: string,
  nowMs: number,
): OperationDisposition | null {
  const rowsForKey = mine(rows, operationKey);
  if (rowsForKey.length === 0) return null;
  let uncertain = false;
  let dispatched = false;
  let verified = false;
  for (const actionRows of byAction(rowsForKey).values()) {
    const block = actionBlocks(actionRows, nowMs);
    if (block === 'outcome_uncertain') uncertain = true;
    else if (block === 'dispatched') dispatched = true;
    else if (block === 'completed_verified') verified = true;
  }
  if (uncertain) return 'outcome_uncertain';
  if (dispatched) return 'dispatched';
  if (verified) return 'completed_verified';
  return null;
}

export interface PlannedPreserve {
  readonly actionId: string;
  readonly outcome: 'outcome_uncertain' | 'released';
}

/**
 * What cancel or emergency stop should record, one entry per action.
 * Every action that holds ticket or gate evidence and has no outcome becomes
 * outcome_uncertain. A released action is not a stand-in for a later one.
 * Released is recorded only for an action the gate has not touched.
 */
export function planPreserve(
  rows: readonly OperationEvidence[],
  operationKey: string,
): readonly PlannedPreserve[] {
  const plans: PlannedPreserve[] = [];
  for (const [actionId, actionRows] of byAction(mine(rows, operationKey))) {
    if (actionId.length === 0 || actionHasOutcome(actionRows)) continue;
    if (hasKind(actionRows, 'ticket') || hasKind(actionRows, 'gate_dispatch')) {
      plans.push({ actionId, outcome: 'outcome_uncertain' });
      continue;
    }
    if (hasKind(actionRows, 'prepared') || hasKind(actionRows, 'approval')) {
      plans.push({ actionId, outcome: 'released' });
    }
  }
  return plans;
}
