import type { DbClient } from '../client/create-prisma-client.js';

export interface ExecutionLivenessInput {
  workerId: string;
  recordedAt: Date;
  gracefulStopAt: Date | null;
  slotCount: number;
  busySlots: number;
  waitingTasks: number;
}

export interface ExecutionTaskRunInput {
  id: string;
  workerId: string;
  taskId: string;
  slotIndex: number | null;
  status: string;
  capabilityId: string;
  provider: string | null;
  modelId: string | null;
  profileDir: string;
  runDir: string;
  uidStart: number;
  uidCount: number;
  stopReason: string | null;
  restartedFrom: string | null;
  updatedAt: Date;
}

/**
 * Upsert the single liveness row for a worker. A later pulse replaces the clock.
 * A recorded graceful stop is kept. Nothing in this process sets it back to null.
 * The owner clears `graceful_stop_at` with the SQL in docs/DEPLOYMENT.md.
 */
export async function upsertExecutionLiveness(db: DbClient, input: ExecutionLivenessInput) {
  const existing = await db.executionHostLiveness.findUnique({
    where: { workerId: input.workerId },
    select: { gracefulStopAt: true },
  });
  const gracefulStopAt = existing?.gracefulStopAt ?? input.gracefulStopAt;
  return db.executionHostLiveness.upsert({
    where: { workerId: input.workerId },
    create: {
      workerId: input.workerId,
      recordedAt: input.recordedAt,
      gracefulStopAt: input.gracefulStopAt,
      slotCount: input.slotCount,
      busySlots: input.busySlots,
      waitingTasks: input.waitingTasks,
    },
    update: {
      recordedAt: input.recordedAt,
      gracefulStopAt,
      slotCount: input.slotCount,
      busySlots: input.busySlots,
      waitingTasks: input.waitingTasks,
    },
  });
}

export async function getExecutionLiveness(db: DbClient, workerId: string) {
  return db.executionHostLiveness.findUnique({ where: { workerId } });
}

/**
 * Insert or replace one task run.
 * An interrupted row stays interrupted. A later upsert cannot move it back to running.
 */
export async function upsertExecutionTaskRun(db: DbClient, input: ExecutionTaskRunInput) {
  const existing = await db.executionTaskRun.findUnique({ where: { id: input.id } });
  if (existing?.status === 'interrupted' && input.status !== 'interrupted') {
    return existing;
  }
  return db.executionTaskRun.upsert({
    where: { id: input.id },
    create: { ...input },
    update: {
      status: input.status,
      slotIndex: input.slotIndex,
      stopReason: input.stopReason,
      profileDir: input.profileDir,
      runDir: input.runDir,
      uidStart: input.uidStart,
      uidCount: input.uidCount,
      restartedFrom: input.restartedFrom,
      updatedAt: input.updatedAt,
    },
  });
}

export async function getExecutionTaskRun(db: DbClient, id: string) {
  return db.executionTaskRun.findUnique({ where: { id } });
}
