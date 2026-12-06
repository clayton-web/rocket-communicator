import { randomBytes } from 'node:crypto';

import type { DbClient } from '../client/create-prisma-client.js';
import { idempotencyKeyConflict, notFound } from '../errors/persistence-errors.js';
import { Prisma } from '../generated/client/index.js';

export const CORE_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
  'outcome_uncertain',
] as const;

export type CoreStatus = (typeof CORE_STATUSES)[number];

export const CORE_MEASUREMENT_CLASSES = [
  'provider_reported',
  'calculated',
  'estimated',
  'unavailable',
] as const;

export type CoreMeasurementClass = (typeof CORE_MEASUREMENT_CLASSES)[number];

const NOTE_LIMIT = 2000;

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
  method: 'browser-deterministic';
  engine: string;
  status: CoreStatus;
  attempt: number;
  isRetry: boolean;
  startedAt: Date;
  stepCount?: number;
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

function boundedNote(note: string): string {
  const trimmed = note.trim();
  if (trimmed.length <= NOTE_LIMIT) {
    return trimmed;
  }
  return trimmed.slice(0, NOTE_LIMIT);
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function createCoreRequest(db: DbClient, input: CreateCoreRequestInput) {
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
  db: DbClient,
  organizationId: string,
  requestId: string,
  status: CoreStatus,
  options?: { onlyIfCurrentStatus?: CoreStatus },
) {
  const updated = await db.coreRequest.updateMany({
    where: {
      id: requestId,
      organizationId,
      ...(options?.onlyIfCurrentStatus === undefined
        ? {}
        : { status: options.onlyIfCurrentStatus }),
    },
    data: { status },
  });
  if (updated.count !== 1) {
    if (options?.onlyIfCurrentStatus !== undefined) {
      return getCoreRequest(db, organizationId, requestId);
    }
    throw notFound('Core request was not found in this organization.');
  }
  return getCoreRequest(db, organizationId, requestId);
}

export async function getCoreRequest(db: DbClient, organizationId: string, requestId: string) {
  const record = await db.coreRequest.findFirst({
    where: { id: requestId, organizationId },
  });
  if (!record) {
    throw notFound('Core request was not found in this organization.');
  }
  return record;
}

export async function listCoreRequests(
  db: DbClient,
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

export async function createCoreExecution(db: DbClient, input: CreateCoreExecutionInput) {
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
    },
  });
}

export async function finishCoreExecution(db: DbClient, input: FinishCoreExecutionInput) {
  const updated = await db.coreExecution.updateMany({
    where: { id: input.executionId, organizationId: input.organizationId },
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
    throw notFound('Core execution was not found in this organization.');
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
  db: DbClient,
  organizationId: string,
  requestId: string,
) {
  return db.coreExecution.findFirst({
    where: { organizationId, requestId },
    orderBy: { startedAt: 'desc' },
  });
}

export async function createCoreUsageRecords(db: DbClient, rows: CreateCoreUsageInput[]) {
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
        },
      }),
    );
  }
  return created;
}

export async function createCoreAuditEvent(db: DbClient, input: CreateCoreAuditInput) {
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
      note: boundedNote(input.note),
    },
  });
}

export async function listCoreExecutionsInWindow(
  db: DbClient,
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
  db: DbClient,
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
  db: DbClient,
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
