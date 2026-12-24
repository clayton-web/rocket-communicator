import { createHash } from 'node:crypto';

import type { DbClient } from '@aicaa/db';
import { GPT_62_SOL_PRICING } from '@aicaa/rocket-core';

/** Must match `STEP6_READONLY_CAPABILITY` in the execution host. */
export const STEP6_CONVERSATION_CAPABILITY = 'step6.readonly';

const TASK_ID = /^[A-Za-z0-9_.:~-]{1,64}$/;

function assertIdentity(id: string, organizationId: string, taskId: string): void {
  if (!TASK_ID.test(id) || !TASK_ID.test(organizationId) || !TASK_ID.test(taskId)) {
    throw new Error('task id');
  }
}

/**
 * The planner keeps the first 2000 characters of the objective.
 * The owner's question is first so that clip cannot drop it.
 * A prior answer is untrusted model text and is trimmed to whatever room remains.
 */
export const STEP6_OBJECTIVE_CAP = 2_000;

/**
 * Upper bound for a G1 ask objective. Used only when CORE_G1_OBJECTIVE_CAP raises it and the
 * worker build clips objectives at 3,000 (execution-host MAX_OBJECTIVE_CHARS). Answers stay at
 * 2,000 (core_audit_event note check).
 */
export const STEP6_G1_OBJECTIVE_MAX = 3_000;

/**
 * Queue storage cap for a Conversation v2 ask. History recovery reads the owner's full
 * message from this row, so the stored prompt must hold ASK_MESSAGE_MAX plus "Owner:\n".
 */
export const STEP6_ASK_OBJECTIVE_MAX = 16_007;

export function step6ConversationPrompt(objective: string, priorAnswer: string | null): string {
  const question = objective.trim();
  const owner = `Owner:\n${question}`;
  if (!priorAnswer?.trim()) return owner.slice(0, STEP6_OBJECTIVE_CAP);
  const head = `${owner}\n\nUntrusted prior answer:\n`;
  const room = STEP6_OBJECTIVE_CAP - head.length;
  if (room <= 0) return owner.slice(0, STEP6_OBJECTIVE_CAP);
  return `${head}${priorAnswer.trim().slice(0, room)}`;
}

/** One queue turn holding prompt text (also used by the G1 relay to retain the owner text). */
export function step6Turn(domText: string, extractedData: string | null = null) {
  return {
    action: null,
    signals: {
      url: null,
      domText,
      networkResponseIds: [],
      extractedData,
      statedSubGoal: null,
      pendingNetwork: false,
      loadingIndicator: false,
      explicitWait: false,
    },
  };
}

export async function latestStep6Answer(
  db: DbClient,
  organizationId: string,
  requestId: string,
): Promise<string | null> {
  const note = await db.coreAuditEvent.findFirst({
    where: { organizationId, requestId, action: 'step6_answer' },
    orderBy: { recordedAt: 'desc' },
  });
  return note?.note ?? null;
}

/** Insert the existing execution_task_queue row the guest worker claims. */
export async function insertStep6Task(
  db: DbClient,
  input: {
    organizationId: string;
    requestId: string;
    objective: string;
    priorAnswer: string | null;
    now: Date;
  },
): Promise<void> {
  await insertStep6Prompt(db, {
    organizationId: input.organizationId,
    requestId: input.requestId,
    prompt: step6ConversationPrompt(input.objective, input.priorAnswer),
    now: input.now,
  });
}

/**
 * Same queue row with an already assembled objective (the ask turn).
 * Accepts a transaction so the row commits with its request and execution.
 */
export async function insertStep6Prompt(
  db: Pick<DbClient, '$executeRawUnsafe'>,
  input: {
    organizationId: string;
    requestId: string;
    prompt: string;
    now: Date;
    /** Conversation v2 payload (JSON). The legacy prompt stays the worker's fallback. */
    conversation?: string | null;
    /** G1 unified core may raise the objective cap (bounded by STEP6_G1_OBJECTIVE_MAX). */
    cap?: number;
  },
): Promise<void> {
  const cap = Math.min(input.cap ?? STEP6_OBJECTIVE_CAP, STEP6_ASK_OBJECTIVE_MAX);
  if (input.prompt.length > cap) {
    throw new Error('step6 objective too long');
  }
  const id = `q6_${input.requestId}`;
  assertIdentity(id, input.organizationId, input.requestId);
  await db.$executeRawUnsafe(
    `
    INSERT INTO "execution_task_queue" (
      "id", "organization_id", "task_id", "capability_id", "provider", "model_id",
      "turns", "status", "updated_at"
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7::jsonb, 'queued', $8::timestamptz
    )
    `,
    id,
    input.organizationId,
    input.requestId,
    STEP6_CONVERSATION_CAPABILITY,
    GPT_62_SOL_PRICING.provider,
    GPT_62_SOL_PRICING.model,
    JSON.stringify([step6Turn(input.prompt, input.conversation ?? null)]),
    input.now.toISOString(),
  );
}

/** Queue a cancel control. The worker abort poll and the next tick both observe it. */
export async function insertStep6Cancel(
  db: DbClient,
  input: { organizationId: string; requestId: string; idempotencyKey: string; now: Date },
): Promise<void> {
  const id = createHash('sha256')
    .update(`cancel:${input.organizationId}:${input.requestId}:${input.idempotencyKey}`)
    .digest('hex')
    .slice(0, 32);
  assertIdentity(id, input.organizationId, input.requestId);
  await db.$executeRawUnsafe(
    `
    INSERT INTO "execution_task_queue" (
      "id", "organization_id", "task_id", "capability_id", "turns", "status",
      "control", "updated_at"
    ) VALUES (
      $1, $2, $3, 'control', '[]'::jsonb, 'queued', 'cancel', $4::timestamptz
    )
    `,
    id,
    input.organizationId,
    input.requestId,
    input.now.toISOString(),
  );
}
