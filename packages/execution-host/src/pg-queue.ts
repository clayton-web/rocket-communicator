import { LIVENESS_STALE_MS, type ProgressSignals, type ScriptedTurn } from '@aicaa/rocket-core';

import {
  CLAIM_CONTROLS_SQL,
  CLAIM_TASKS_SQL,
  CONTROL_CAPABILITY,
  assertTaskIdentity,
  type ClaimInput,
  type ControlKind,
  type EnqueueControl,
  type EnqueueTask,
  type HeartbeatInput,
  type QueueControl,
  type QueueStatus,
  type QueuedTask,
  type TaskQueue,
} from './queue.js';

export interface SqlClient {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T>;
}

interface QueueSqlRow {
  id: string;
  organization_id: string;
  task_id: string;
  capability_id: string;
  provider: string | null;
  model_id: string | null;
  turns: unknown;
  baseline: unknown;
  operation_key: string | null;
  payload_digest: string | null;
  scenario: string | null;
  action_kind: string | null;
  http_method: string | null;
  target_url: string | null;
  recipient: string | null;
  thread_ref: string | null;
  approval_id: string | null;
  status: string;
  control: string | null;
  redirect_status: number | null;
  redirect_method: string | null;
  redirect_url: string | null;
  redirect_digest: string | null;
}

function stamp(ms: number): string {
  return new Date(ms).toISOString();
}

function asJson<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  return parsed as T;
}

function asTurns(value: unknown): ScriptedTurn[] {
  const parsed = asJson<unknown>(value);
  if (!Array.isArray(parsed)) return [];
  return parsed as ScriptedTurn[];
}

function viewTask(row: QueueSqlRow): QueuedTask {
  return {
    id: row.id,
    organizationId: row.organization_id,
    taskId: row.task_id,
    capabilityId: row.capability_id,
    provider: row.provider,
    modelId: row.model_id,
    turns: asTurns(row.turns),
    baseline: asJson<ProgressSignals>(row.baseline),
    operationKey: row.operation_key,
    payloadDigest: row.payload_digest,
    scenario: row.scenario,
    actionKind: row.action_kind,
    method: row.http_method,
    targetUrl: row.target_url,
    recipient: row.recipient,
    threadRef: row.thread_ref,
    status: row.status as QueueStatus,
  };
}

function viewControl(row: QueueSqlRow): QueueControl {
  return {
    id: row.id,
    kind: row.control as ControlKind,
    taskId: row.task_id,
    redirectStatus: row.redirect_status,
    redirectMethod: row.redirect_method,
    redirectUrl: row.redirect_url,
    redirectDigest: row.redirect_digest,
    approvalId: row.approval_id,
  };
}

const ROW_SQL = `
SELECT "id", "organization_id", "task_id", "capability_id", "provider", "model_id",
       "turns", "baseline", "operation_key", "payload_digest", "scenario",
       "action_kind", "http_method", "target_url", "recipient", "thread_ref", "approval_id",
       "status", "control",
       "redirect_status", "redirect_method", "redirect_url", "redirect_digest"
FROM "execution_task_queue"
`;

async function claimIds(tx: SqlClient, sql: string, input: ClaimInput): Promise<string[]> {
  if (input.limit <= 0) return [];
  const selected = await tx.$queryRawUnsafe<Array<{ id: string }>>(
    sql,
    input.organizationId,
    stamp(input.nowMs),
    input.limit,
  );
  const ids = selected.map((row) => row.id);
  const expires = stamp(input.nowMs + input.leaseMs);
  for (const id of ids) {
    await tx.$executeRawUnsafe(
      `
      UPDATE "execution_task_queue"
      SET "status" = 'leased',
          "lease_owner" = $1,
          "lease_expires_at" = $2::timestamptz,
          "updated_at" = $2::timestamptz
      WHERE "id" = $3
      `,
      input.workerId,
      expires,
      id,
    );
  }
  return ids;
}

async function load(tx: SqlClient, ids: readonly string[]): Promise<QueueSqlRow[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map((_, index) => `$${index + 1}`).join(', ');
  return tx.$queryRawUnsafe<QueueSqlRow[]>(
    `${ROW_SQL} WHERE "id" IN (${placeholders}) ORDER BY "created_at", "id"`,
    ...ids,
  );
}

export function createPostgresQueue(db: SqlClient): TaskQueue {
  return {
    async enqueue(input: EnqueueTask) {
      assertTaskIdentity(input);
      if (input.capabilityId === CONTROL_CAPABILITY) throw new Error('control capability');
      await db.$executeRawUnsafe(
        `
        INSERT INTO "execution_task_queue" (
          "id", "organization_id", "task_id", "capability_id", "provider", "model_id",
          "turns", "baseline", "operation_key", "payload_digest", "scenario",
          "action_kind", "http_method", "target_url", "recipient", "thread_ref",
          "status", "updated_at"
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11,
          $12, $13, $14, $15, $16, 'queued', $17::timestamptz
        )
        `,
        input.id,
        input.organizationId,
        input.taskId,
        input.capabilityId,
        input.provider ?? null,
        input.modelId ?? null,
        JSON.stringify(input.turns),
        input.baseline ? JSON.stringify(input.baseline) : null,
        input.operationKey ?? null,
        input.payloadDigest ?? null,
        input.scenario ?? null,
        input.actionKind ?? null,
        input.method ?? null,
        input.targetUrl ?? null,
        input.recipient ?? null,
        input.threadRef ?? null,
        stamp(input.nowMs),
      );
    },
    async enqueueControl(input: EnqueueControl) {
      const taskId = input.taskId ?? input.id;
      assertTaskIdentity({ id: input.id, organizationId: input.organizationId, taskId });
      await db.$executeRawUnsafe(
        `
        INSERT INTO "execution_task_queue" (
          "id", "organization_id", "task_id", "capability_id", "turns", "status",
          "control", "redirect_status", "redirect_method", "redirect_url", "redirect_digest",
          "approval_id", "updated_at"
        ) VALUES (
          $1, $2, $3, $4, '[]'::jsonb, 'queued', $5, $6, $7, $8, $9, $10, $11::timestamptz
        )
        `,
        input.id,
        input.organizationId,
        taskId,
        CONTROL_CAPABILITY,
        input.kind,
        input.redirectStatus ?? null,
        input.redirectMethod ?? null,
        input.redirectUrl ?? null,
        input.redirectDigest ?? null,
        input.approvalId ?? null,
        stamp(input.nowMs),
      );
    },
    async claim(input) {
      return db.$transaction(async (tx) => {
        const ids = await claimIds(tx, CLAIM_TASKS_SQL, input);
        const rows = await load(tx, ids);
        return rows.map(viewTask);
      });
    },
    async claimControls(input) {
      return db.$transaction(async (tx) => {
        const ids = await claimIds(tx, CLAIM_CONTROLS_SQL, input);
        const rows = await load(tx, ids);
        return rows.map(viewControl);
      });
    },
    async pendingCancel(organizationId, taskId) {
      const rows = await db.$queryRawUnsafe<Array<{ present: number }>>(
        `
        SELECT 1 AS present
        FROM "execution_task_queue"
        WHERE "organization_id" = $1
          AND "task_id" = $2
          AND "control" = 'cancel'
          AND "status" = 'queued'
        LIMIT 1
        `,
        organizationId,
        taskId,
      );
      return rows.length > 0;
    },
    async cancelQueued(organizationId, taskId) {
      return db.$transaction(async (tx) => {
        const updated = await tx.$queryRawUnsafe<Array<{ id: string }>>(
          `
          UPDATE "execution_task_queue"
          SET "status" = 'cancelled',
              "lease_owner" = NULL,
              "lease_expires_at" = NULL,
              "updated_at" = CURRENT_TIMESTAMP
          WHERE "organization_id" = $1
            AND "task_id" = $2
            AND "capability_id" <> 'control'
            AND "status" IN ('queued', 'leased')
          RETURNING "id"
          `,
          organizationId,
          taskId,
        );
        if (updated.length > 0) return 'cancelled' as const;
        const existing = await tx.$queryRawUnsafe<Array<{ status: string }>>(
          `
          SELECT "status"
          FROM "execution_task_queue"
          WHERE "organization_id" = $1
            AND "task_id" = $2
            AND "capability_id" <> 'control'
          `,
          organizationId,
          taskId,
        );
        const status = existing[0]?.status;
        if (status === 'running') return 'already_running' as const;
        return 'not_found' as const;
      });
    },
    async markRunning(id, workerId, nowMs, leaseMs) {
      await db.$executeRawUnsafe(
        `
        UPDATE "execution_task_queue"
        SET "status" = 'running',
            "lease_expires_at" = $3::timestamptz,
            "updated_at" = $4::timestamptz
        WHERE "id" = $1 AND "lease_owner" = $2 AND "status" IN ('leased', 'running')
        `,
        id,
        workerId,
        stamp(nowMs + leaseMs),
        stamp(nowMs),
      );
    },
    async finish(id, workerId, status) {
      await db.$executeRawUnsafe(
        `
        UPDATE "execution_task_queue"
        SET "status" = $3,
            "lease_owner" = NULL,
            "lease_expires_at" = NULL,
            "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = $1 AND "lease_owner" = $2 AND "status" <> 'interrupted'
        `,
        id,
        workerId,
        status,
      );
    },
    async heartbeat(input: HeartbeatInput) {
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `
          UPDATE "execution_task_queue"
          SET "lease_expires_at" = $2::timestamptz, "updated_at" = $3::timestamptz
          WHERE "lease_owner" = $1 AND "status" IN ('leased', 'running')
          `,
          input.workerId,
          stamp(input.nowMs + input.leaseMs),
          stamp(input.nowMs),
        );
        await tx.$executeRawUnsafe(
          `
          INSERT INTO "execution_host_liveness" (
            "worker_id", "recorded_at", "graceful_stop_at", "slot_count", "busy_slots", "waiting_tasks"
          ) VALUES ($1, $2::timestamptz, $3::timestamptz, $4, $5, $6)
          ON CONFLICT ("worker_id") DO UPDATE SET
            "recorded_at" = EXCLUDED."recorded_at",
            "graceful_stop_at" = COALESCE("execution_host_liveness"."graceful_stop_at", EXCLUDED."graceful_stop_at"),
            "slot_count" = EXCLUDED."slot_count",
            "busy_slots" = EXCLUDED."busy_slots",
            "waiting_tasks" = EXCLUDED."waiting_tasks"
          `,
          input.workerId,
          stamp(input.nowMs),
          input.gracefulStopAtMs === null ? null : stamp(input.gracefulStopAtMs),
          input.slotCount,
          input.busySlots,
          input.waitingTasks,
        );
      });
    },
    async interruptOwnRunning(workerId) {
      const rows = await db.$queryRawUnsafe<Array<{ task_id: string }>>(
        `
        UPDATE "execution_task_queue"
        SET "status" = 'interrupted',
            "lease_owner" = NULL,
            "lease_expires_at" = NULL,
            "updated_at" = CURRENT_TIMESTAMP
        WHERE "lease_owner" = $1
          AND "status" = 'running'
          AND "capability_id" <> 'control'
        RETURNING "task_id"
        `,
        workerId,
      );
      return rows.map((row) => row.task_id);
    },
    async sweepLost(nowMs) {
      const cutoff = stamp(nowMs - LIVENESS_STALE_MS);
      const rows = await db.$queryRawUnsafe<Array<{ task_id: string }>>(
        `
        UPDATE "execution_task_queue" AS q
        SET "status" = 'interrupted',
            "lease_owner" = NULL,
            "lease_expires_at" = NULL,
            "updated_at" = $1::timestamptz
        WHERE q."status" = 'running'
          AND EXISTS (
            SELECT 1 FROM "execution_host_liveness" AS l
            WHERE l."worker_id" = q."lease_owner"
              AND l."graceful_stop_at" IS NULL
              AND l."recorded_at" <= $2::timestamptz
          )
        RETURNING q."task_id"
        `,
        stamp(nowMs),
        cutoff,
      );
      return rows.map((row) => row.task_id);
    },
    async getByTaskId(organizationId, taskId) {
      const rows = await db.$queryRawUnsafe<QueueSqlRow[]>(
        `${ROW_SQL} WHERE "organization_id" = $1 AND "task_id" = $2 AND "capability_id" <> 'control' LIMIT 1`,
        organizationId,
        taskId,
      );
      const row = rows[0];
      if (!row || row.capability_id === CONTROL_CAPABILITY) return null;
      return viewTask(row);
    },
  };
}
