import { randomBytes } from 'node:crypto';
import type { CoreStatus, DbClient } from '@aicaa/db';
import { loadCoreIndex } from './core-db';
import { logOperationalFailure } from '@/lib/observability/failure';

function leaseId(): string {
  return `lease_${randomBytes(8).toString('hex')}`;
}

async function commitTerminal(
  db: DbClient,
  input: {
    organizationId: string;
    requestId: string;
    executionId: string;
    status: CoreStatus;
    completedAt: Date;
    durationMs: number;
    outcomeKind: string;
    verificationReference: string | null;
    errorClass: string | null;
    stepCount: number;
  },
) {
  const index = await loadCoreIndex();
  return db.$transaction(async (tx) => {
    const marked = await index.markCoreRequestStatus(
      tx,
      input.organizationId,
      input.requestId,
      input.status,
      { onlyIfCurrentStatusIn: ['running', 'awaiting_approval'] },
    );
    const aligned = marked.status === input.status;
    const finished = await index.finishCoreExecution(tx, {
      organizationId: input.organizationId,
      executionId: input.executionId,
      status: aligned ? input.status : 'outcome_uncertain',
      completedAt: input.completedAt,
      durationMs: input.durationMs,
      outcomeKind: aligned ? input.outcomeKind : 'outcome_uncertain',
      verificationReference: aligned ? input.verificationReference : null,
      errorClass: aligned ? input.errorClass : 'cancelled_during_continuation',
      stepCount: input.stepCount,
      attempt: 1,
      isRetry: false,
    });
    return { finished, marked };
  });
}

export async function confirmRecordedApproval(input: {
  db: DbClient;
  organizationId: string;
  actorId: string;
  approvalId: string;
  actionHash: string;
  now?: () => Date;
}): Promise<
  { outcome: 'conflict' } | { outcome: 'continued'; requestId: string; outcomeKind: string }
> {
  const now = input.now ?? (() => new Date());
  const lease = leaseId();
  const consumed = await (
    await loadCoreIndex()
  ).consumeCoreApproval(input.db, {
    organizationId: input.organizationId,
    approvalId: input.approvalId,
    actorId: input.actorId,
    actionHash: input.actionHash,
    now: now(),
    leaseId: lease,
  });
  if (consumed.outcome !== 'consumed') return { outcome: 'conflict' };
  try {
    await (
      await loadCoreIndex()
    ).createCoreAuditEvent(input.db, {
      organizationId: input.organizationId,
      actorKind: 'owner',
      ownerId: input.actorId,
      action: 'approval_consumed',
      outcome: 'recorded',
      requestId: consumed.requestId,
      executionId: consumed.executionId,
      correlationId: null,
      note: 'Approval consumed once. Continuation has not acted yet.',
    });
  } catch (auditError) {
    logOperationalFailure(auditError, {
      operation: 'core.ai.approval_consumed_audit',
      force: true,
    });
  }
  const approval = await (
    await loadCoreIndex()
  )
    .getCoreApproval(input.db, input.organizationId, input.approvalId)
    .catch(() => null);
  if (!approval) {
    return {
      outcome: 'continued',
      requestId: consumed.requestId,
      outcomeKind: 'outcome_uncertain',
    };
  }
  const gatedRequest = await (
    await loadCoreIndex()
  ).getCoreRequest(input.db, input.organizationId, consumed.requestId);
  if (gatedRequest.workflowId === 'step6.readonly' && approval.actionType === 'conversation') {
    await commitTerminal(input.db, {
      organizationId: input.organizationId,
      requestId: consumed.requestId,
      executionId: consumed.executionId,
      status: 'completed',
      completedAt: now(),
      durationMs: 0,
      outcomeKind: 'approval_confirmed',
      verificationReference: null,
      errorClass: null,
      stepCount: approval.stepIndex,
    });
    await (
      await loadCoreIndex()
    ).createCoreAuditEvent(input.db, {
      organizationId: input.organizationId,
      actorKind: 'system',
      ownerId: input.actorId,
      action: 'step6_answer',
      outcome: 'recorded',
      requestId: consumed.requestId,
      executionId: consumed.executionId,
      correlationId: null,
      note: 'Approved. Rocket still does not send, publish, book, pay, sign, submit, or delete. You can do that yourself.',
    });
    return {
      outcome: 'continued',
      requestId: consumed.requestId,
      outcomeKind: 'approval_confirmed',
    };
  }
  // Historical mock-browser approvals cannot authorize a new execution.
  await commitTerminal(input.db, {
    organizationId: input.organizationId,
    requestId: consumed.requestId,
    executionId: consumed.executionId,
    status: 'outcome_uncertain',
    completedAt: now(),
    durationMs: 0,
    outcomeKind: 'outcome_uncertain',
    verificationReference: null,
    errorClass: 'session_missing',
    stepCount: approval.stepIndex,
  });
  return {
    outcome: 'continued',
    requestId: consumed.requestId,
    outcomeKind: 'outcome_uncertain',
  };
}

export async function rejectAndStop(input: {
  db: DbClient;
  organizationId: string;
  actorId: string;
  approvalId: string;
  actionHash: string;
  now?: () => Date;
}): Promise<{ outcome: 'conflict' } | { outcome: 'rejected'; requestId: string }> {
  const result = await (
    await loadCoreIndex()
  ).rejectCoreApproval(input.db, {
    organizationId: input.organizationId,
    approvalId: input.approvalId,
    actorId: input.actorId,
    actionHash: input.actionHash,
    now: (input.now ?? (() => new Date()))(),
  });
  if (result.outcome !== 'rejected') return { outcome: 'conflict' };
  await (
    await loadCoreIndex()
  ).createCoreAuditEvent(input.db, {
    organizationId: input.organizationId,
    actorKind: 'owner',
    ownerId: input.actorId,
    action: 'approval_rejected',
    outcome: 'cancelled',
    requestId: result.requestId,
    executionId: result.executionId,
    correlationId: null,
    note: 'Approval rejected. The consequential action was not run.',
  });
  return { outcome: 'rejected', requestId: result.requestId };
}
