import { randomBytes } from 'node:crypto';

import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';
import { idempotencyKeyConflict, invalidState, notFound } from '../errors/persistence-errors.js';
import { Prisma } from '../generated/client/index.js';

export type CoreDb = DbClient | DbTransaction;

export const CORE_STATUSES = [
  'pending',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
  'outcome_uncertain',
] as const;

export type CoreStatus = (typeof CORE_STATUSES)[number];

export const CORE_METHODS = [
  'browser-deterministic',
  'browser-ai',
  'deterministic-lookup',
] as const;
export type CoreMethod = (typeof CORE_METHODS)[number];

const TRANSITIONS: Record<CoreStatus, readonly CoreStatus[]> = {
  pending: ['running', 'cancelled', 'failed', 'completed'],
  running: ['awaiting_approval', 'completed', 'failed', 'cancelled', 'outcome_uncertain'],
  awaiting_approval: ['running', 'cancelled', 'failed', 'outcome_uncertain'],
  completed: [],
  failed: [],
  cancelled: [],
  outcome_uncertain: [],
};

export function canTransitionCoreStatus(from: CoreStatus, to: CoreStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

const WRITABLE_EXECUTION_STATUSES: readonly CoreStatus[] = ['running', 'awaiting_approval'];

export const CORE_MEASUREMENT_CLASSES = [
  'provider_reported',
  'calculated',
  'estimated',
  'unavailable',
] as const;

export type CoreMeasurementClass = (typeof CORE_MEASUREMENT_CLASSES)[number];

const NOTE_LIMIT = 2000;
/**
 * A worker answer (action step6_answer) may be up to 8,000 characters: conversation v2
 * answers. core_audit_event.note is VARCHAR(8000) from migration
 * 20261217120000_core_audit_note_answer_length. Every other note keeps the 2,000 limit.
 */
export const STEP6_ANSWER_NOTE_LIMIT = 8000;

export interface CreateCoreRequestInput {
  organizationId: string;
  actorId: string;
  source: string;
  derivedDescription: string;
  workflowId: string;
  workflowVersion: string;
  idempotencyKey: string;
  parentId?: string | null;
  correlationId?: string | null;
}

export interface CreateCoreExecutionInput {
  requestId: string;
  organizationId: string;
  method: CoreMethod;
  engine: string;
  status: CoreStatus;
  attempt: number;
  isRetry: boolean;
  startedAt: Date;
  stepCount?: number;
  modelProvider?: string | null;
  modelId?: string | null;
  contextDigest?: string | null;
  contextRefs?: Prisma.InputJsonValue | null;
  continuationOwner?: string | null;
}

export interface FinishCoreExecutionInput {
  organizationId: string;
  executionId: string;
  status: CoreStatus;
  completedAt: Date;
  durationMs: number;
  outcomeKind: string | null;
  verificationReference: string | null;
  errorClass: string | null;
  stepCount: number;
  attempt: number;
  isRetry: boolean;
}

export interface CreateCoreUsageInput {
  executionId: string;
  organizationId: string;
  kind: string;
  quantity: number | null;
  unit: string;
  costAmount: number | null;
  currency: string | null;
  pricingVersion: string | null;
  measurementClass: CoreMeasurementClass;
  commitmentState?: 'outstanding' | 'settled' | 'released' | 'uncertain' | null;
  callSequence?: number | null;
  callClass?: string | null;
  recordedAt?: Date;
}

export interface CreateCoreAuditInput {
  organizationId: string;
  actorKind: 'owner' | 'system';
  ownerId: string | null;
  action: string;
  outcome: string;
  requestId: string | null;
  executionId: string | null;
  correlationId: string | null;
  note: string;
}

export interface CoreHistoryCursor {
  createdAt: string;
  id: string;
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`;
}

function boundedNote(note: string, limit: number = NOTE_LIMIT): string {
  const trimmed = note.trim();
  if (trimmed.length <= limit) {
    return trimmed;
  }
  return trimmed.slice(0, limit);
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function createCoreRequest(db: CoreDb, input: CreateCoreRequestInput) {
  const data = {
    id: newId('cr'),
    organizationId: input.organizationId,
    actorId: input.actorId,
    source: input.source,
    derivedDescription: input.derivedDescription,
    workflowId: input.workflowId,
    workflowVersion: input.workflowVersion,
    status: 'pending' as const,
    parentId: input.parentId ?? null,
    idempotencyKey: input.idempotencyKey,
  };

  try {
    const record = await db.coreRequest.create({ data });
    await createCoreAuditEvent(db, {
      organizationId: input.organizationId,
      actorKind: 'owner',
      ownerId: input.actorId,
      action: 'turn_accepted',
      outcome: 'recorded',
      requestId: record.id,
      executionId: null,
      correlationId: input.correlationId ?? null,
      note: boundedNote(input.derivedDescription),
    });
    return { record, created: true as const };
  } catch (error) {
    if (!isUniqueConflict(error)) {
      throw error;
    }
    const existing = await db.coreRequest.findFirst({
      where: {
        organizationId: input.organizationId,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (!existing) {
      throw error;
    }
    if (
      existing.workflowId !== input.workflowId ||
      existing.derivedDescription !== input.derivedDescription
    ) {
      throw idempotencyKeyConflict('Idempotency key was reused with a different Core turn.');
    }
    return { record: existing, created: false as const };
  }
}

export async function markCoreRequestStatus(
  db: CoreDb,
  organizationId: string,
  requestId: string,
  status: CoreStatus,
  options?: { onlyIfCurrentStatus?: CoreStatus; onlyIfCurrentStatusIn?: readonly CoreStatus[] },
) {
  const current = await getCoreRequest(db, organizationId, requestId);
  const currentStatus = current.status as CoreStatus;
  const guard =
    options?.onlyIfCurrentStatusIn ??
    (options?.onlyIfCurrentStatus === undefined ? null : [options.onlyIfCurrentStatus]);
  if (guard && !guard.includes(currentStatus)) {
    return current;
  }
  if (!canTransitionCoreStatus(currentStatus, status)) {
    throw invalidState(`Core request cannot move from ${currentStatus} to ${status}.`);
  }
  const updated = await db.coreRequest.updateMany({
    where: { id: requestId, organizationId, status: currentStatus },
    data: { status },
  });
  if (updated.count !== 1) {
    return getCoreRequest(db, organizationId, requestId);
  }
  return getCoreRequest(db, organizationId, requestId);
}

export async function getCoreRequest(db: CoreDb, organizationId: string, requestId: string) {
  const record = await db.coreRequest.findFirst({
    where: { id: requestId, organizationId },
  });
  if (!record) {
    throw notFound('Core request was not found in this organization.');
  }
  return record;
}

export async function listCoreRequests(
  db: CoreDb,
  organizationId: string,
  options: { limit: number; cursor?: CoreHistoryCursor | null },
) {
  const limit = Math.min(Math.max(options.limit, 1), 50);
  const cursor = options.cursor;
  const rows = await db.coreRequest.findMany({
    where: {
      organizationId,
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: new Date(cursor.createdAt) } },
              { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null;
  return { items: page, nextCursor };
}

export async function createCoreExecution(db: CoreDb, input: CreateCoreExecutionInput) {
  return db.coreExecution.create({
    data: {
      id: newId('cx'),
      requestId: input.requestId,
      organizationId: input.organizationId,
      method: input.method,
      engine: input.engine,
      status: input.status,
      attempt: input.attempt,
      isRetry: input.isRetry,
      startedAt: input.startedAt,
      stepCount: input.stepCount ?? 0,
      modelProvider: input.modelProvider ?? null,
      modelId: input.modelId ?? null,
      contextDigest: input.contextDigest ?? null,
      contextRefs: input.contextRefs ?? undefined,
      continuationOwner: input.continuationOwner ?? null,
    },
  });
}

export async function finishCoreExecution(db: CoreDb, input: FinishCoreExecutionInput) {
  const updated = await db.coreExecution.updateMany({
    where: {
      id: input.executionId,
      organizationId: input.organizationId,
      status: { in: [...WRITABLE_EXECUTION_STATUSES] },
    },
    data: {
      status: input.status,
      completedAt: input.completedAt,
      durationMs: input.durationMs,
      outcomeKind: input.outcomeKind,
      verificationReference: input.verificationReference,
      errorClass: input.errorClass,
      stepCount: input.stepCount,
      attempt: input.attempt,
      isRetry: input.isRetry,
    },
  });
  if (updated.count !== 1) {
    const existing = await db.coreExecution.findFirst({
      where: { id: input.executionId, organizationId: input.organizationId },
    });
    if (!existing) {
      throw notFound('Core execution was not found in this organization.');
    }
    return existing;
  }
  const record = await db.coreExecution.findFirst({
    where: { id: input.executionId, organizationId: input.organizationId },
  });
  if (!record) {
    throw notFound('Core execution was not found in this organization.');
  }
  return record;
}

export async function getCoreExecutionForRequest(
  db: CoreDb,
  organizationId: string,
  requestId: string,
) {
  return db.coreExecution.findFirst({
    where: { organizationId, requestId },
    orderBy: { startedAt: 'desc' },
  });
}

export async function createCoreUsageRecords(db: CoreDb, rows: CreateCoreUsageInput[]) {
  if (rows.length === 0) {
    return [];
  }
  const created = [];
  for (const row of rows) {
    created.push(
      await db.coreUsageRecord.create({
        data: {
          id: newId('cu'),
          executionId: row.executionId,
          organizationId: row.organizationId,
          kind: row.kind,
          quantity: row.quantity,
          unit: row.unit,
          costAmount: row.costAmount,
          currency: row.currency,
          pricingVersion: row.pricingVersion,
          measurementClass: row.measurementClass,
          commitmentState: row.commitmentState ?? null,
          callSequence: row.callSequence ?? null,
          callClass: row.callClass ?? null,
          ...(row.recordedAt ? { recordedAt: row.recordedAt } : {}),
        },
      }),
    );
  }
  return created;
}

export async function createCoreAuditEvent(db: CoreDb, input: CreateCoreAuditInput) {
  return db.coreAuditEvent.create({
    data: {
      id: newId('ca'),
      organizationId: input.organizationId,
      actorKind: input.actorKind,
      ownerId: input.ownerId,
      action: input.action,
      outcome: input.outcome,
      requestId: input.requestId,
      executionId: input.executionId,
      correlationId: input.correlationId,
      note: boundedNote(
        input.note,
        input.action === 'step6_answer' ? STEP6_ANSWER_NOTE_LIMIT : NOTE_LIMIT,
      ),
    },
  });
}

export async function listCoreExecutionsInWindow(
  db: CoreDb,
  organizationId: string,
  from: Date,
  to: Date,
) {
  return db.coreExecution.findMany({
    where: {
      organizationId,
      startedAt: { gte: from, lt: to },
    },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
  });
}

export async function listCoreUsageInWindow(
  db: CoreDb,
  organizationId: string,
  from: Date,
  to: Date,
) {
  return db.coreUsageRecord.findMany({
    where: {
      organizationId,
      recordedAt: { gte: from, lt: to },
    },
    orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
  });
}

export async function countCoreRequestsInWindow(
  db: CoreDb,
  organizationId: string,
  from: Date,
  to: Date,
) {
  return db.coreRequest.count({
    where: {
      organizationId,
      createdAt: { gte: from, lt: to },
    },
  });
}
