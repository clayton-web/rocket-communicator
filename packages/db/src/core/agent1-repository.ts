import { createHash, randomBytes } from 'node:crypto';

import {
  durableSpendSql,
  parseDurableSpendRow,
  SPEND_LIMITS_OFF,
  withinSpendLimits,
} from '@aicaa/rocket-core';

import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';
import { domainConflict, notFound } from '../errors/persistence-errors.js';
import type { CoreDb } from './core-repository.js';
import { preserveConsequentialOutcomeInTransaction } from './s2-history.js';

/** Dollar limits are optional only when the caller passes {@link SPEND_LIMITS_OFF}. */
export interface CoreSpendLimits {
  readonly taskLimitUsd: number | null;
  readonly monthLimitUsd: number | null;
}

export { SPEND_LIMITS_OFF };

function utcMonthWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

/**
 * Spend and approval persistence. Lock order is always global, then organization, then task.
 * Released rows are omitted from the counted sum. Outstanding, settled, and uncertain count once.
 * A missing or malformed total refuses. It is not treated as zero.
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

export interface ReserveCoreSpendInput {
  organizationId: string;
  requestId: string;
  executionId: string;
  callSequence: number;
  callClass: string;
  reservationUsd: number | null;
  pricingVersion: string | null;
  now?: Date;
  /** Unset by default. Pass numbers to enforce a task or month ceiling. */
  limits?: CoreSpendLimits;
}

export type ReserveCoreSpendResult =
  | { outcome: 'reserved'; id: string; amount: number }
  | { outcome: 'existing'; id: string; state: string | null; amount: number | null }
  | {
      outcome: 'refused';
      reason: 'unknown_price' | 'task' | 'organization_month' | 'global_month' | 'malformed';
    };

const USAGE_COST_CONSTRAINT = 'core_usage_record_cost_amount_finite_nonneg_check';

function isUsageCostConstraintError(error: unknown): boolean {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) parts.push(current.message);
    if (typeof current === 'object' && 'meta' in current) {
      parts.push(JSON.stringify(current.meta ?? {}));
    }
    current = typeof current === 'object' && 'cause' in current ? current.cause : undefined;
  }
  return parts.join('\n').includes(USAGE_COST_CONSTRAINT);
}

export async function reserveCoreSpend(
  db: DbClient,
  input: ReserveCoreSpendInput,
): Promise<ReserveCoreSpendResult> {
  try {
    return await db.$transaction(async (tx) => {
      await lockSpendScope(tx, input.organizationId, input.requestId);
      const existing = await tx.coreUsageRecord.findFirst({
        where: { executionId: input.executionId, callSequence: input.callSequence },
      });
      if (existing) {
        const reservation =
          existing.callSequence === null
            ? null
            : await tx.coreUsageRecord.findFirst({
                where: {
                  organizationId: input.organizationId,
                  executionId: input.executionId,
                  kind: 'reservation',
                  quantity: existing.callSequence,
                },
              });
        return {
          outcome: 'existing' as const,
          id: existing.id,
          state: existing.commitmentState,
          amount: reservation?.costAmount ?? existing.costAmount,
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
      const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
        durableSpendSql(),
        JSON.stringify(executionIds),
        input.organizationId,
        month.start,
        month.end,
      );
      const parsed = parseDurableSpendRow(rows[0]);
      if (!parsed.ok) return { outcome: 'refused' as const, reason: 'malformed' as const };
      const decision = withinSpendLimits({
        taskUsd: parsed.totals.taskUsd,
        organizationMonthUsd: parsed.totals.organizationMonthUsd,
        globalMonthUsd: parsed.totals.globalMonthUsd,
        reservationUsd: input.reservationUsd,
        limits: input.limits,
      });
      if (!decision.ok) {
        return { outcome: 'refused' as const, reason: decision.reason };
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
  } catch (error) {
    if (isUsageCostConstraintError(error)) {
      return { outcome: 'refused' as const, reason: 'malformed' as const };
    }
    throw error;
  }
}

export interface CoreSpendUsage {
  inputTokens: number;
  outputTokens: number;
  calculatedUsd: number;
  pricingVersion: string;
  /** provider: tokens came from the provider. estimated: a local bound, not a provider report. */
  source: 'provider' | 'estimated';
  /**
   * Cached subset of inputTokens. Omit or null when the provider did not report it.
   * Zero is a report. It is not the same as an absent field.
   */
  cachedInputTokens?: number | null;
  /**
   * Money the provider response itself included. Omit or null when it did not.
   * Never copied from calculatedUsd.
   */
  providerReportedUsd?: number | null;
}

export interface SettleCoreSpendInput {
  organizationId: string;
  executionId: string;
  callSequence: number;
  usage: CoreSpendUsage | null;
}

interface CommitmentRow {
  id: string;
  executionId: string;
  organizationId: string;
  callSequence: number | null;
  costAmount: number | null;
  pricingVersion: string | null;
  recordedAt: Date;
  commitmentState: string | null;
}

function usageRowId(executionId: string, callSequence: number, kind: string): string {
  return createHash('sha256')
    .update(`${kind}:${executionId}:${callSequence}`)
    .digest('hex')
    .slice(0, 32);
}

/** Id the previous host reconcile used for one calculated_cost row. */
function legacyCalculatedCostId(executionId: string, callSequence: number): string {
  return createHash('sha256')
    .update(`ro:${executionId}:${callSequence}`)
    .digest('hex')
    .slice(0, 32);
}

function finiteNonNegative(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function costMeasurementClass(source: CoreSpendUsage['source']): 'calculated' | 'estimated' {
  return source === 'provider' ? 'calculated' : 'estimated';
}

function isUniqueConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (
    current !== undefined &&
    current !== null &&
    typeof current === 'object' &&
    !seen.has(current)
  ) {
    seen.add(current);
    if ('code' in current && current.code === 'P2002') return true;
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

/** The stored commitment amount is still the reservation, so it can be split off. */
function reservationAmount(row: CommitmentRow): number | null {
  if (row.callSequence === null || !finiteNonNegative(row.costAmount)) return null;
  return row.costAmount;
}

async function writeReservation(
  tx: DbTransaction,
  row: CommitmentRow,
  amount: number,
  commitmentState: 'settled' | 'uncertain',
): Promise<void> {
  await tx.coreUsageRecord.create({
    data: {
      id: usageRowId(row.executionId, row.callSequence ?? 0, 'reservation'),
      executionId: row.executionId,
      organizationId: row.organizationId,
      kind: 'reservation',
      quantity: row.callSequence,
      unit: 'usd',
      costAmount: amount,
      currency: 'USD',
      pricingVersion: row.pricingVersion,
      measurementClass: 'estimated',
      commitmentState,
      recordedAt: row.recordedAt,
    },
  });
}

async function writeMeasurement(
  tx: DbTransaction,
  row: CommitmentRow,
  kind: string,
  quantity: number | null,
  unit: string,
  costAmount: number | null,
  currency: string | null,
  measurementClass: 'provider_reported' | 'calculated' | 'estimated',
  pricingVersion: string,
): Promise<void> {
  if (row.callSequence === null) return;
  await tx.coreUsageRecord.create({
    data: {
      id: usageRowId(row.executionId, row.callSequence, kind),
      executionId: row.executionId,
      organizationId: row.organizationId,
      kind,
      quantity,
      unit,
      costAmount,
      currency,
      pricingVersion,
      measurementClass,
      commitmentState: null,
      callSequence: null,
    },
  });
}

/** Token rows, and a provider cost only when the response included one. */
async function writeReportedUsage(
  tx: DbTransaction,
  row: CommitmentRow,
  usage: CoreSpendUsage,
): Promise<void> {
  const tokenClass = usage.source === 'provider' ? 'provider_reported' : 'estimated';
  await writeMeasurement(
    tx,
    row,
    'input_tokens',
    usage.inputTokens,
    'token',
    null,
    null,
    tokenClass,
    usage.pricingVersion,
  );
  await writeMeasurement(
    tx,
    row,
    'output_tokens',
    usage.outputTokens,
    'token',
    null,
    null,
    tokenClass,
    usage.pricingVersion,
  );
  if (finiteNonNegative(usage.cachedInputTokens)) {
    await writeMeasurement(
      tx,
      row,
      'cached_input_tokens',
      usage.cachedInputTokens,
      'token',
      null,
      null,
      tokenClass,
      usage.pricingVersion,
    );
    const uncached = usage.inputTokens - usage.cachedInputTokens;
    if (finiteNonNegative(uncached)) {
      await writeMeasurement(
        tx,
        row,
        'uncached_input_tokens',
        uncached,
        'token',
        null,
        null,
        tokenClass,
        usage.pricingVersion,
      );
    }
  }
  if (finiteNonNegative(usage.providerReportedUsd)) {
    await writeMeasurement(
      tx,
      row,
      'provider_reported_cost',
      null,
      'usd',
      usage.providerReportedUsd,
      'USD',
      'provider_reported',
      usage.pricingVersion,
    );
  }
}

/**
 * A calculated actual above the call's reservation (review F8). Enforcement already
 * refuses any new reservation once the counted total reaches a ceiling; the caller
 * uses this signal to set the organization stop so one overrun is the bound.
 */
export interface ReservationOverrun {
  reservedUsd: number;
  actualUsd: number;
}

export function reservationOverrun(
  reserved: number | null,
  actualUsd: number,
): ReservationOverrun | null {
  if (reserved === null || !finiteNonNegative(actualUsd)) return null;
  return actualUsd > reserved ? { reservedUsd: reserved, actualUsd } : null;
}

/** Missing usage becomes uncertain and keeps the reservation. A second settle does not add cost. */
export async function settleCoreSpend(db: DbClient, input: SettleCoreSpendInput) {
  return db.$transaction(async (tx) => {
    const row = await tx.coreUsageRecord.findFirst({
      where: {
        organizationId: input.organizationId,
        executionId: input.executionId,
        callSequence: input.callSequence,
        kind: 'ai_cost_commitment',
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
    const reserved = reservationAmount(row);
    const claimed = await tx.coreUsageRecord.updateMany({
      where: { id: row.id, commitmentState: 'outstanding' },
      data: {
        commitmentState: 'settled',
        pricingVersion: input.usage.pricingVersion,
        currency: 'USD',
        ...(reserved === null
          ? {}
          : {
              costAmount: input.usage.calculatedUsd,
              measurementClass: costMeasurementClass(input.usage.source),
            }),
      },
    });
    if (claimed.count !== 1) {
      const current = await tx.coreUsageRecord.findFirst({ where: { id: row.id } });
      return { row: current ?? row, transitioned: false as const };
    }
    if (reserved !== null) {
      await writeReservation(tx, row, reserved, 'settled');
    }
    await writeReportedUsage(tx, row, input.usage);
    const updated = await tx.coreUsageRecord.findFirst({ where: { id: row.id } });
    const overrun = reservationOverrun(reserved, input.usage.calculatedUsd);
    return { row: updated ?? row, transitioned: true as const, ...(overrun ? { overrun } : {}) };
  });
}

/**
 * Records actual usage for one call whose commitment is already uncertain.
 * The reservation stays on its own row. A replay of the same call does not add rows.
 */
export async function recordReconciledSpend(
  db: DbClient,
  input: {
    organizationId: string;
    executionId: string;
    callSequence: number;
    usage: CoreSpendUsage;
  },
) {
  try {
    return await db.$transaction(async (tx) => {
      const reservationId = usageRowId(input.executionId, input.callSequence, 'reservation');
      const existing = await tx.coreUsageRecord.findFirst({ where: { id: reservationId } });
      if (existing) return { recorded: false as const };
      const legacy = await tx.coreUsageRecord.findFirst({
        where: {
          id: legacyCalculatedCostId(input.executionId, input.callSequence),
          kind: 'calculated_cost',
        },
      });
      if (legacy) return { recorded: false as const };
      const row = await tx.coreUsageRecord.findFirst({
        where: {
          organizationId: input.organizationId,
          executionId: input.executionId,
          callSequence: input.callSequence,
          kind: 'ai_cost_commitment',
        },
      });
      if (!row || row.commitmentState !== 'uncertain') return { recorded: false as const };
      const reserved = reservationAmount(row);
      if (reserved !== null) {
        const claimed = await tx.coreUsageRecord.updateMany({
          where: { id: row.id, commitmentState: 'uncertain' },
          data: {
            costAmount: input.usage.calculatedUsd,
            measurementClass: costMeasurementClass(input.usage.source),
            pricingVersion: input.usage.pricingVersion,
            currency: 'USD',
          },
        });
        if (claimed.count !== 1) return { recorded: false as const };
        await writeReservation(tx, row, reserved, 'uncertain');
      }
      await writeReportedUsage(tx, row, input.usage);
      const overrun = reservationOverrun(reserved, input.usage.calculatedUsd);
      return { recorded: true as const, ...(overrun ? { overrun } : {}) };
    });
  } catch (error) {
    if (isUniqueConflict(error)) return { recorded: false as const };
    throw error;
  }
}

/** A reservation is released only when the provider call was not sent. */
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
    select: {
      kind: true,
      commitmentState: true,
      costAmount: true,
      measurementClass: true,
      quantity: true,
      callSequence: true,
    },
  });
  const reservedCalls = new Set<number>();
  for (const row of rows) {
    if (row.kind === 'reservation' && row.quantity !== null) reservedCalls.add(row.quantity);
  }
  let committed = 0;
  let countedAgainstCeiling = 0;
  let calculated = 0;
  let sawCalculated = false;
  let sawEstimatedActual = false;
  for (const row of rows) {
    if (row.kind === 'reservation') {
      committed += row.costAmount ?? 0;
      if (row.commitmentState !== 'settled') countedAgainstCeiling += row.costAmount ?? 0;
      continue;
    }
    if (row.kind === 'ai_cost_commitment') {
      const counted =
        row.commitmentState === 'outstanding' ||
        row.commitmentState === 'uncertain' ||
        row.commitmentState === 'settled';
      const linked = row.callSequence !== null && reservedCalls.has(row.callSequence);
      if (counted && !linked) {
        committed += row.costAmount ?? 0;
        countedAgainstCeiling += row.costAmount ?? 0;
      }
      if (linked && row.commitmentState === 'settled') countedAgainstCeiling += row.costAmount ?? 0;
      if (
        linked &&
        row.costAmount !== null &&
        (row.commitmentState === 'settled' || row.commitmentState === 'uncertain')
      ) {
        calculated += row.costAmount;
        if (row.measurementClass === 'calculated') sawCalculated = true;
        else if (row.measurementClass === 'estimated') sawEstimatedActual = true;
      }
      continue;
    }
    // Legacy calculated_cost is the actual only while this execution has no reservation row.
    if (
      row.kind === 'calculated_cost' &&
      row.measurementClass === 'calculated' &&
      reservedCalls.size === 0
    ) {
      calculated += row.costAmount ?? 0;
      sawCalculated = true;
    }
  }
  const measurementClass = sawCalculated
    ? 'calculated'
    : sawEstimatedActual || committed > 0
      ? 'estimated'
      : 'unavailable';
  // `committed` is the worst-case hold: reservation rows plus unlinked commitments.
  // `countedAgainstCeiling` is the durableSpendSql rule: a settled call counts its
  // actual cost, an outstanding or uncertain call its reservation, each call once.
  return { committed, calculated, countedAgainstCeiling, measurementClass };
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
    const prepared = await tx.coreActionEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        decision: input.requestId,
        kind: 'action_prepared',
      },
    });
    const preserved = prepared
      ? await preserveConsequentialOutcomeInTransaction(tx, {
          organizationId: input.organizationId,
          actionId: prepared.actionId,
          control: 'cancel',
        })
      : { outcome: null as string | null };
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
        outcomeKind: preserved.outcome ?? 'cancelled',
        errorClass: preserved.outcome ? null : 'cancelled',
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
