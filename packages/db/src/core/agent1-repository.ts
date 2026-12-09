import { createHash, randomBytes } from 'node:crypto';

import type { DbClient } from '../client/create-prisma-client.js';
import { domainConflict, notFound } from '../errors/persistence-errors.js';
import type { CoreDb } from './core-repository.js';

/**
 * Fallback only when a caller does not pass ceilings. The named OD-3 constants
 * live in packages/rocket-core/src/spend.ts. Objective turns always pass them,
 * or a lower evaluation ceiling. These numbers are not a second authority.
 */
const CEILING_FALLBACK = {
  taskUsd: 0.5,
  organizationMonthUsd: 50,
  globalMonthUsd: 50,
  evaluationUsd: null as number | null,
};

function utcMonthWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

function countedUsdOf(
  rows: readonly { commitmentState: string | null; costAmount: number | null }[],
): number {
  let total = 0;
  for (const row of rows) {
    if (
      row.commitmentState === 'outstanding' ||
      row.commitmentState === 'settled' ||
      row.commitmentState === 'uncertain'
    ) {
      total += row.costAmount ?? 0;
    }
  }
  return total;
}

/**
 * Spend and approval persistence. Lock order is always global, then organization, then task.
 * Released rows are omitted from the counted sum. Outstanding, settled, and uncertain count once.
 */

const LOCK_GLOBAL = 4101;
const LOCK_ORGANIZATION = 4102;
const LOCK_TASK = 4103;

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`;
}

function lockKey(text: string): number {
  return createHash('sha256').update(text).digest().readInt32BE(0);
}

async function lockSpendScope(
  db: CoreDb,
  organizationId: string,
  requestId: string,
): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(CAST(${LOCK_GLOBAL} AS int), CAST(${1} AS int))`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(CAST(${LOCK_ORGANIZATION} AS int), CAST(${lockKey(organizationId)} AS int))`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(CAST(${LOCK_TASK} AS int), CAST(${lockKey(requestId)} AS int))`;
}

const COUNTED = ['outstanding', 'settled', 'uncertain'] as const;

async function countedUsd(
  db: CoreDb,
  where: {
    organizationId?: string;
    executionId?: { in: string[] };
    recordedAt?: { gte: Date; lt: Date };
  },
): Promise<number> {
  const rows = await db.coreUsageRecord.findMany({
    where: { ...where, commitmentState: { in: [...COUNTED] } },
    select: { commitmentState: true, costAmount: true },
  });
  return countedUsdOf(rows);
}

export interface ReserveCoreSpendInput {
  organizationId: string;
  requestId: string;
  executionId: string;
  callSequence: number;
  callClass: string;
  reservationUsd: number | null;
  pricingVersion: string | null;
  now?: Date;
  limits?: {
    taskUsd: number;
    organizationMonthUsd: number;
    globalMonthUsd: number;
    evaluationUsd?: number | null;
  };
}

export type ReserveCoreSpendResult =
  | { outcome: 'reserved'; id: string; amount: number }
  | { outcome: 'existing'; id: string; state: string | null; amount: number | null }
  | {
      outcome: 'refused';
      reason: 'unknown_price' | 'task' | 'organization_month' | 'global_month' | 'evaluation';
    };

export async function reserveCoreSpend(
  db: DbClient,
  input: ReserveCoreSpendInput,
): Promise<ReserveCoreSpendResult> {
  return db.$transaction(async (tx) => {
    await lockSpendScope(tx, input.organizationId, input.requestId);
    const existing = await tx.coreUsageRecord.findFirst({
      where: { executionId: input.executionId, callSequence: input.callSequence },
    });
    if (existing) {
      return {
        outcome: 'existing' as const,
        id: existing.id,
        state: existing.commitmentState,
        amount: existing.costAmount,
      };
    }
    if (input.reservationUsd === null || !Number.isFinite(input.reservationUsd)) {
      return { outcome: 'refused' as const, reason: 'unknown_price' as const };
    }
    const executions = await tx.coreExecution.findMany({
      where: { organizationId: input.organizationId, requestId: input.requestId },
      select: { id: true },
    });
    const executionIds = [...new Set([...executions.map((row) => row.id), input.executionId])];
    const now = input.now ?? new Date();
    const month = utcMonthWindow(now);
    const [taskUsd, organizationMonthUsd, globalMonthUsd] = await Promise.all([
      countedUsd(tx, { executionId: { in: executionIds } }),
      countedUsd(tx, {
        organizationId: input.organizationId,
        recordedAt: { gte: month.start, lt: month.end },
      }),
      countedUsd(tx, { recordedAt: { gte: month.start, lt: month.end } }),
    ]);
    const reservationUsd = input.reservationUsd;
    const ceilings = {
      taskUsd: input.limits?.taskUsd ?? CEILING_FALLBACK.taskUsd,
      organizationMonthUsd:
        input.limits?.organizationMonthUsd ?? CEILING_FALLBACK.organizationMonthUsd,
      globalMonthUsd: input.limits?.globalMonthUsd ?? CEILING_FALLBACK.globalMonthUsd,
      evaluationUsd: input.limits?.evaluationUsd ?? CEILING_FALLBACK.evaluationUsd,
    };
    const reason =
      taskUsd + reservationUsd > ceilings.taskUsd
        ? 'task'
        : organizationMonthUsd + reservationUsd > ceilings.organizationMonthUsd
          ? 'organization_month'
          : globalMonthUsd + reservationUsd > ceilings.globalMonthUsd
            ? 'global_month'
            : ceilings.evaluationUsd !== null &&
                globalMonthUsd + reservationUsd > ceilings.evaluationUsd
              ? 'evaluation'
              : null;
    if (reason) {
      return { outcome: 'refused' as const, reason };
    }
    const created = await tx.coreUsageRecord.create({
      data: {
        id: newId('cu'),
        executionId: input.executionId,
        organizationId: input.organizationId,
        kind: 'ai_cost_commitment',
        quantity: null,
        unit: 'usd',
        costAmount: input.reservationUsd,
        currency: 'USD',
        pricingVersion: input.pricingVersion,
        measurementClass: 'estimated',
        commitmentState: 'outstanding',
        callSequence: input.callSequence,
        callClass: input.callClass,
        recordedAt: now,
      },
    });
    return { outcome: 'reserved' as const, id: created.id, amount: input.reservationUsd };
  });
}

export interface SettleCoreSpendInput {
  organizationId: string;
  executionId: string;
  callSequence: number;
  usage: {
    inputTokens: number;
    outputTokens: number;
    calculatedUsd: number;
    pricingVersion: string;
    /** provider: the model reported these tokens. estimated: a local bound, not a provider report. */
    source: 'provider' | 'estimated';
  } | null;
}

/** Missing usage becomes uncertain and keeps the reservation. A second settle does not add cost. */
export async function settleCoreSpend(db: DbClient, input: SettleCoreSpendInput) {
  return db.$transaction(async (tx) => {
    const row = await tx.coreUsageRecord.findFirst({
      where: {
        organizationId: input.organizationId,
        executionId: input.executionId,
        callSequence: input.callSequence,
      },
    });
    if (!row) throw notFound('Core spend commitment was not found in this organization.');
    if (row.commitmentState !== 'outstanding') {
      return { row, transitioned: false as const };
    }
    if (input.usage === null) {
      const claimed = await tx.coreUsageRecord.updateMany({
        where: { id: row.id, commitmentState: 'outstanding' },
        data: { commitmentState: 'uncertain', measurementClass: 'unavailable' },
      });
      if (claimed.count !== 1) {
        const current = await tx.coreUsageRecord.findFirst({ where: { id: row.id } });
        return { row: current ?? row, transitioned: false as const };
      }
      const updated = await tx.coreUsageRecord.findFirst({ where: { id: row.id } });
      return { row: updated ?? row, transitioned: true as const };
    }
    const provider = input.usage.source === 'provider';
    const claimed = await tx.coreUsageRecord.updateMany({
      where: { id: row.id, commitmentState: 'outstanding' },
      data: {
        commitmentState: 'settled',
        measurementClass: provider ? 'provider_reported' : 'estimated',
        pricingVersion: input.usage.pricingVersion,
        currency: 'USD',
      },
    });
    if (claimed.count !== 1) {
      const current = await tx.coreUsageRecord.findFirst({ where: { id: row.id } });
      return { row: current ?? row, transitioned: false as const };
    }
    const tokenClass = provider ? 'provider_reported' : 'estimated';
    // Calculated cost is recorded only from provider-reported tokens.
    // A local bound is estimated and is not labeled calculated.
    await tx.coreUsageRecord.create({
      data: {
        id: newId('cu'),
        executionId: input.executionId,
        organizationId: input.organizationId,
        kind: provider ? 'calculated_cost' : 'estimated_cost',
        quantity: null,
        unit: 'usd',
        costAmount: input.usage.calculatedUsd,
        currency: 'USD',
        pricingVersion: input.usage.pricingVersion,
        measurementClass: provider ? 'calculated' : 'estimated',
        commitmentState: null,
        callSequence: null,
        callClass: null,
      },
    });
    await tx.coreUsageRecord.create({
      data: {
        id: newId('cu'),
        executionId: input.executionId,
        organizationId: input.organizationId,
        kind: 'input_tokens',
        quantity: input.usage.inputTokens,
        unit: 'token',
        costAmount: null,
        currency: null,
        pricingVersion: input.usage.pricingVersion,
        measurementClass: tokenClass,
        commitmentState: null,
      },
    });
    await tx.coreUsageRecord.create({
      data: {
        id: newId('cu'),
        executionId: input.executionId,
        organizationId: input.organizationId,
        kind: 'output_tokens',
        quantity: input.usage.outputTokens,
        unit: 'token',
        costAmount: null,
        currency: null,
        pricingVersion: input.usage.pricingVersion,
        measurementClass: tokenClass,
        commitmentState: null,
      },
    });
    const updated = await tx.coreUsageRecord.findFirst({ where: { id: row.id } });
    return { row: updated ?? row, transitioned: true as const };
  });
}

/**
 * A reservation is released only when the provider call was demonstrably not sent.
 * Outstanding rows only. Uncertain commitments (call sent, usage unknown) stay
 * counted. Nothing here resets a ledger.
 */
export async function releaseCoreSpend(
  db: CoreDb,
  input: { organizationId: string; executionId: string; callSequence: number },
) {
  const row = await db.coreUsageRecord.findFirst({
    where: {
      organizationId: input.organizationId,
      executionId: input.executionId,
      callSequence: input.callSequence,
      commitmentState: 'outstanding',
    },
  });
  if (!row) return null;
  return db.coreUsageRecord.update({
    where: { id: row.id },
    data: { commitmentState: 'released' },
  });
}

export interface CreateCoreApprovalInput {
  organizationId: string;
  requestId: string;
  executionId: string;
  stepIndex: number;
  actorId: string;
  actionHash: string;
  permissionsHash: string;
  actionType: string;
  targetOrigin: string;
  targetPath: string;
  selector: string | null;
  elementIdentity: string | null;
  accessibleName: string | null;
  formAction: string | null;
  formMethod: string | null;
  payloadHash: string;
  summary: string;
  expiresAt: Date;
}

export async function createCoreApproval(db: CoreDb, input: CreateCoreApprovalInput) {
  return db.coreApproval.create({
    data: {
      id: newId('cap'),
      organizationId: input.organizationId,
      requestId: input.requestId,
      executionId: input.executionId,
      stepIndex: input.stepIndex,
      actorId: input.actorId,
      actionHash: input.actionHash,
      permissionsHash: input.permissionsHash,
      actionType: input.actionType,
      targetOrigin: input.targetOrigin,
      targetPath: input.targetPath,
      selector: input.selector,
      elementIdentity: input.elementIdentity,
      accessibleName: input.accessibleName,
      formAction: input.formAction,
      formMethod: input.formMethod,
      payloadHash: input.payloadHash,
      summary: input.summary.slice(0, 500),
      decision: 'pending',
      expiresAt: input.expiresAt,
    },
  });
}

export async function getCoreApproval(db: CoreDb, organizationId: string, approvalId: string) {
  const row = await db.coreApproval.findFirst({ where: { id: approvalId, organizationId } });
  if (!row) throw notFound('Core approval was not found in this organization.');
  return row;
}

export interface ConsumeCoreApprovalInput {
  organizationId: string;
  approvalId: string;
  actorId: string;
  actionHash: string;
  now: Date;
  leaseId: string;
}

export async function consumeCoreApproval(db: DbClient, input: ConsumeCoreApprovalInput) {
  try {
    return await db.$transaction(async (tx) => {
      const approval = await tx.coreApproval.findFirst({
        where: { id: input.approvalId, organizationId: input.organizationId },
      });
      if (
        !approval ||
        approval.decision !== 'pending' ||
        approval.consumedAt !== null ||
        approval.actorId !== input.actorId ||
        approval.actionHash !== input.actionHash ||
        approval.expiresAt.getTime() <= input.now.getTime()
      ) {
        return { outcome: 'conflict' as const };
      }
      const updated = await tx.coreApproval.updateMany({
        where: {
          id: approval.id,
          organizationId: input.organizationId,
          decision: 'pending',
          consumedAt: null,
          actionHash: input.actionHash,
          actorId: input.actorId,
        },
        data: { decision: 'approved', consumedAt: input.now, decidedAt: input.now },
      });
      if (updated.count !== 1) return { outcome: 'conflict' as const };
      const owned = await tx.coreExecution.updateMany({
        where: {
          id: approval.executionId,
          organizationId: input.organizationId,
          status: 'awaiting_approval',
          continuationOwner: null,
        },
        data: { continuationOwner: input.leaseId, status: 'running' },
      });
      if (owned.count !== 1) throw domainConflict('Approval continuation was not acquired.');
      const request = await tx.coreRequest.updateMany({
        where: {
          id: approval.requestId,
          organizationId: input.organizationId,
          status: 'awaiting_approval',
        },
        data: { status: 'running' },
      });
      if (request.count !== 1) throw domainConflict('Approval continuation was not acquired.');
      return {
        outcome: 'consumed' as const,
        approvalId: approval.id,
        executionId: approval.executionId,
        requestId: approval.requestId,
      };
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'DOMAIN_CONFLICT') {
      return { outcome: 'conflict' as const };
    }
    throw error;
  }
}

export async function rejectCoreApproval(
  db: DbClient,
  input: {
    organizationId: string;
    approvalId: string;
    actorId: string;
    actionHash: string;
    now: Date;
  },
) {
  return db.$transaction(async (tx) => {
    const approval = await tx.coreApproval.findFirst({
      where: { id: input.approvalId, organizationId: input.organizationId },
    });
    if (
      !approval ||
      approval.decision !== 'pending' ||
      approval.actorId !== input.actorId ||
      approval.actionHash !== input.actionHash
    ) {
      return { outcome: 'conflict' as const };
    }
    const updated = await tx.coreApproval.updateMany({
      where: {
        id: approval.id,
        organizationId: input.organizationId,
        decision: 'pending',
        actorId: input.actorId,
        actionHash: input.actionHash,
      },
      data: { decision: 'rejected', decidedAt: input.now },
    });
    if (updated.count !== 1) return { outcome: 'conflict' as const };
    await tx.coreExecution.updateMany({
      where: {
        id: approval.executionId,
        organizationId: input.organizationId,
        status: 'awaiting_approval',
      },
      data: {
        status: 'cancelled',
        completedAt: input.now,
        outcomeKind: 'approval_rejected',
        errorClass: 'approval_rejected',
      },
    });
    await tx.coreRequest.updateMany({
      where: {
        id: approval.requestId,
        organizationId: input.organizationId,
        status: 'awaiting_approval',
      },
      data: { status: 'cancelled' },
    });
    return {
      outcome: 'rejected' as const,
      requestId: approval.requestId,
      executionId: approval.executionId,
    };
  });
}

export async function findPendingApproval(db: CoreDb, organizationId: string, requestId: string) {
  return db.coreApproval.findFirst({
    where: {
      organizationId,
      requestId,
      decision: 'pending',
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function findLatestCoreApproval(
  db: CoreDb,
  organizationId: string,
  requestId: string,
) {
  return db.coreApproval.findFirst({
    where: { organizationId, requestId },
    orderBy: { createdAt: 'desc' },
  });
}

export async function summarizeCoreSpend(db: CoreDb, organizationId: string, executionId: string) {
  const rows = await db.coreUsageRecord.findMany({
    where: { organizationId, executionId },
    select: { kind: true, commitmentState: true, costAmount: true, measurementClass: true },
  });
  let committed = 0;
  let calculated = 0;
  for (const row of rows) {
    if (row.kind === 'ai_cost_commitment') {
      if (
        row.commitmentState === 'outstanding' ||
        row.commitmentState === 'uncertain' ||
        row.commitmentState === 'settled'
      ) {
        committed += row.costAmount ?? 0;
      }
    } else if (row.measurementClass === 'calculated') {
      calculated += row.costAmount ?? 0;
    }
  }
  const measurementClass =
    calculated > 0 ? 'calculated' : committed > 0 ? 'estimated' : 'unavailable';
  return { committed, calculated, measurementClass };
}

/** Cancel closes the request, a still-open execution, and a pending approval together. */
export async function closeCancelledRun(
  db: DbClient,
  input: { organizationId: string; requestId: string; now: Date },
) {
  return db.$transaction(async (tx) => {
    const request = await tx.coreRequest.findFirst({
      where: { id: input.requestId, organizationId: input.organizationId },
    });
    if (!request || !['pending', 'running', 'awaiting_approval'].includes(request.status)) {
      return { closed: false as const };
    }
    const closedRequest = await tx.coreRequest.updateMany({
      where: {
        id: request.id,
        organizationId: input.organizationId,
        status: request.status,
      },
      data: { status: 'cancelled' },
    });
    if (closedRequest.count !== 1) {
      return { closed: false as const };
    }
    await tx.coreExecution.updateMany({
      where: {
        requestId: request.id,
        organizationId: input.organizationId,
        status: { in: ['running', 'awaiting_approval', 'pending'] },
      },
      data: {
        status: 'cancelled',
        completedAt: input.now,
        outcomeKind: 'cancelled',
        errorClass: 'cancelled',
      },
    });
    await tx.coreApproval.updateMany({
      where: {
        requestId: request.id,
        organizationId: input.organizationId,
        decision: 'pending',
      },
      data: { decision: 'rejected', decidedAt: input.now },
    });
    return { closed: true as const };
  });
}

export async function listCoreStepNotes(db: CoreDb, organizationId: string, executionId: string) {
  return db.coreAuditEvent.findMany({
    where: { organizationId, executionId, action: 'step_recorded' },
    orderBy: { recordedAt: 'asc' },
    select: { note: true },
  });
}

export async function invalidateCoreApproval(
  db: CoreDb,
  input: { organizationId: string; approvalId: string; now: Date },
) {
  const updated = await db.coreApproval.updateMany({
    where: {
      id: input.approvalId,
      organizationId: input.organizationId,
      decision: { in: ['pending', 'approved'] },
    },
    data: { decision: 'invalidated', decidedAt: input.now },
  });
  return updated.count === 1;
}
