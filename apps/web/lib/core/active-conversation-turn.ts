import type { DbClient } from '@aicaa/db';
import { STEP6_CONVERSATION_CAPABILITY } from './step6-queue';

const MAX_TURN_AGE_MS = 15 * 60_000;

/** A live, leased, owner-authenticated ask, not cancelled and not under an organization stop. */
export async function isActiveConversationTurn(
  db: DbClient,
  {
    organizationId,
    actorId,
    requestId,
  }: { organizationId: string; actorId: string; requestId: string },
  signal: AbortSignal,
): Promise<boolean> {
  const now = new Date();
  const [turn, lease, cancel, stop] = await Promise.all([
    db.coreRequest.findFirst({
      where: {
        id: requestId,
        organizationId,
        actorId,
        source: 'owner',
        workflowId: STEP6_CONVERSATION_CAPABILITY,
        status: 'running',
        createdAt: { gt: new Date(now.getTime() - MAX_TURN_AGE_MS) },
      },
      select: { id: true },
    }),
    db.executionTaskQueue.findFirst({
      where: {
        id: 'q6_' + requestId,
        taskId: requestId,
        organizationId,
        capabilityId: STEP6_CONVERSATION_CAPABILITY,
        control: null,
        status: { in: ['leased', 'running'] },
        leaseOwner: { not: null },
        leaseExpiresAt: { gt: now },
      },
      select: { id: true },
    }),
    db.executionTaskQueue.findFirst({
      where: {
        organizationId,
        taskId: requestId,
        control: 'cancel',
        status: { in: ['queued', 'leased', 'running'] },
      },
      select: { id: true },
    }),
    db.executionOrgStop.findUnique({
      where: { organizationId },
      select: { organizationId: true },
    }),
  ]);
  return Boolean(turn && lease && !cancel && !stop && !signal.aborted);
}
