import type { DbClient } from '@aicaa/db';

import { deriveOperationKey } from './operation-key.js';

export type ApprovalClaim =
  | { ok: true }
  | {
      ok: false;
      reason: 'approval_unverified' | 'approval_mismatch' | 'approval_reused' | 'expired';
    };

/**
 * The owner's decision stores decision=approved and consumedAt together.
 * A pending row is not a decision. The host claims an approved, unexpired
 * row whose recorded target is this task's operation, once.
 */
export function approvalOperationKey(approval: {
  readonly formMethod: string | null;
  readonly targetOrigin: string;
  readonly targetPath: string;
  readonly formAction: string | null;
}): string | null {
  if (!approval.targetOrigin || !approval.targetPath) return null;
  const method =
    approval.formMethod && approval.formMethod.length > 0 ? approval.formMethod : 'POST';
  let target: string;
  try {
    target = new URL(approval.targetPath, approval.targetOrigin).toString();
  } catch {
    return null;
  }
  return deriveOperationKey({
    method,
    target,
    recipient: approval.formAction,
  });
}

export async function claimHostApproval(
  db: DbClient,
  input: {
    readonly organizationId: string;
    readonly taskId: string;
    readonly approvalId: string;
    readonly operationKey: string | null;
    readonly nowMs: number;
  },
  commit: () => boolean,
): Promise<ApprovalClaim> {
  try {
    return await db.$transaction(async (tx) => {
      const approval = await tx.coreApproval.findFirst({
        where: { id: input.approvalId, organizationId: input.organizationId },
      });
      if (!approval || approval.decision !== 'approved' || approval.consumedAt === null) {
        return { ok: false, reason: 'approval_unverified' };
      }
      if (approval.expiresAt.getTime() <= input.nowMs) {
        return { ok: false, reason: 'expired' };
      }
      const approvalKey = approvalOperationKey(approval);
      if (!input.operationKey || approvalKey !== input.operationKey) {
        return { ok: false, reason: 'approval_mismatch' };
      }
      if (approval.hostClaimedTaskId !== null) {
        return { ok: false, reason: 'approval_reused' };
      }
      const claimed = await tx.coreApproval.updateMany({
        where: {
          id: approval.id,
          organizationId: input.organizationId,
          decision: 'approved',
          consumedAt: { not: null },
          hostClaimedTaskId: null,
          expiresAt: { gt: new Date(input.nowMs) },
        },
        data: { hostClaimedTaskId: input.taskId },
      });
      if (claimed.count !== 1) return { ok: false, reason: 'approval_reused' };
      if (!commit()) throw new Error('approval_state');
      return { ok: true };
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'approval_state') {
      return { ok: false, reason: 'approval_unverified' };
    }
    throw error;
  }
}
