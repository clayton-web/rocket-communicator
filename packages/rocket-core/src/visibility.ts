import { UNRESOLVED_GRACE_MS, type CoreStatus } from './execution.js';

export interface ApprovalVisibility {
  readonly decision: string;
  readonly expiresAtMs: number;
}

export interface RunVisibility {
  readonly waitingForApproval: boolean;
  readonly unresolved: boolean;
  readonly detail: string | null;
  /** A cancelled or uncertain run never means no external action. */
  readonly externalAction: 'unknown' | 'none_recorded' | 'recorded';
}

/**
 * Derived on read. Elapsed time never proves termination.
 * Waiting for approval is distinct from active execution.
 */
export function deriveRunVisibility(input: {
  readonly nowMs: number;
  readonly requestStatus: CoreStatus;
  readonly executionStatus: CoreStatus | null;
  readonly startedAtMs: number | null;
  readonly maxDurationMs: number;
  readonly approval: ApprovalVisibility | null;
}): RunVisibility {
  const terminalRequest =
    input.requestStatus === 'completed' ||
    input.requestStatus === 'failed' ||
    input.requestStatus === 'cancelled' ||
    input.requestStatus === 'outcome_uncertain';
  const externalAction: RunVisibility['externalAction'] =
    input.requestStatus === 'cancelled' ||
    input.requestStatus === 'outcome_uncertain' ||
    input.executionStatus === 'outcome_uncertain' ||
    input.executionStatus === 'cancelled'
      ? 'unknown'
      : input.requestStatus === 'completed'
        ? 'recorded'
        : 'none_recorded';

  const approvalPending = input.approval?.decision === 'pending';
  const approvalExpired =
    approvalPending && input.approval !== null && input.approval.expiresAtMs <= input.nowMs;
  const waitingForApproval =
    input.requestStatus === 'awaiting_approval' && approvalPending && !approvalExpired;

  if (approvalExpired || input.approval?.decision === 'expired') {
    return {
      waitingForApproval: false,
      unresolved: true,
      detail: 'expired or abandoned approval; unresolved, not terminated',
      externalAction: 'unknown',
    };
  }

  const staleAnchor = input.startedAtMs;
  const stale =
    staleAnchor !== null &&
    input.nowMs > staleAnchor + input.maxDurationMs + UNRESOLVED_GRACE_MS &&
    (input.requestStatus === 'running' || input.executionStatus === 'running');

  if (stale && !terminalRequest) {
    const missingExecution = input.requestStatus === 'running' && input.executionStatus === null;
    return {
      waitingForApproval: false,
      unresolved: true,
      detail: missingExecution
        ? 'recovery persistence left a running request without an execution'
        : 'unresolved (uncertain; may still be running or aborted)',
      externalAction: 'unknown',
    };
  }

  return {
    waitingForApproval,
    unresolved: false,
    detail: waitingForApproval ? 'waiting for approval' : null,
    externalAction,
  };
}
