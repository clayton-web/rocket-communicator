import type { DbClient } from '@aicaa/db';

import { OWNER_PREFIX, type ContextTurn } from '../ask';
import { sha256Hex } from '../digest';
import { selectInstructions, type SelectedInstructions } from '../g1/folders';
import type { RouteDecision } from '../g1/policy';
import { step6Turn } from '../step6-queue';
import {
  configuredRelayBots,
  isRelayEnabled,
  redactRelaySecrets,
  resolveRelayEndpoint,
  type RelayEnv,
} from './access';
import { chooseBot, type RelayBotConfig } from './bots';
import {
  applyCallback,
  constantTimeEqual,
  isTerminal,
  newJob,
  parseCallback,
  sweepTimeouts,
  type RelayJob,
  type RelayJobState,
} from './callback';
import { submitRelayJob, type RelayEndpoint, type RelayTransport } from './client';
import { buildJobPayload, type RelayContextTurn, type RelayReturnRef } from './context';
import { isAttachmentsEnabled } from '../attachments/http';
import { getAttachmentStorage } from '../attachments/storage';
import { isConventionalPhotoEnhanceEnabled } from '../photo-enhance/flag';
import { runConventionalPhotoEdit } from '../photo-enhance/run';
import {
  completeRelayReturn,
  expireRelayReturns,
  recordInlineRelayReturn,
  relayOutboundFiles,
  reserveRelayReturn,
} from '../attachments/relay';
import type { RelayInputRef } from './context';
import { checkRelayGate, relayLimitsFromEnv } from './guard';

/**
 * G1 relay wiring (CORE_G1_RELAY, default off). Rocket keeps the turn: the request, one
 * core_execution (engine g1-relay) holding the job state, the owner text in a queue row the
 * worker never claims, and the answer as the usual step6_answer audit note. No new tables.
 */

type Runtime = Pick<
  typeof import('@aicaa/db/runtime'),
  'markCoreRequestStatus' | 'createCoreExecution' | 'finishCoreExecution' | 'createCoreAuditEvent'
>;

/** Interactive transaction client. */
type Tx = Omit<DbClient, '$on' | '$connect' | '$disconnect' | '$transaction' | '$extends'>;

export const RELAY_ENGINE = 'g1-relay';
export const RELAY_PROVIDER = 'grok-bot-relay';
export const RELAY_QUEUE_CAPABILITY = 'g1.relay';
/** The worker claims only status 'queued', so this row only retains the owner text. */
export const RELAY_QUEUE_STATUS = 'relay';
export const RELAY_INSTRUCTION_BUDGET = 2_400;
export const RELAY_ANSWER_MAX = 2_000;
export const RELAY_CALLBACK_SECRET_MIN = 32;
const DAY_MS = 86_400_000;

const fetchTransport: RelayTransport = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  return { status: res.status, body: (await res.text()).slice(0, 4_096) };
};
let transportOverride: RelayTransport | null = null;
/** Tests point the webhook caller at a local mock; production uses fetch. */
export function setRelayTransportForTests(transport: RelayTransport | null): void {
  transportOverride = transport;
}

export type RelayPlan =
  | {
      readonly kind: 'relay';
      readonly bot: RelayBotConfig;
      readonly endpoint: RelayEndpoint;
      readonly callbackUrl: string;
      readonly instructions: SelectedInstructions;
    }
  | { readonly kind: 'core'; readonly reason: string };

function httpsUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

/** Stored job state (JSON). seen is kept as a list. */
interface StoredJob {
  jobId: string;
  attempt: number;
  state: RelayJobState;
  botId: string;
  runUuid: string | null;
  submit: 'pending' | 'accepted' | 'rejected' | 'unknown';
  submittedAtMs: number | null;
  startedAtMs: number | null;
  lastEventAtMs: number | null;
  progress: string | null;
  failure: string | null;
  seen: string[];
  limitations: string[];
  removedLinks: string[];
  artifacts: { name: string; mime: string; sha256: string; bytes: number }[];
}

function store(job: RelayJob, extra: Pick<StoredJob, 'botId' | 'runUuid' | 'submit'>): StoredJob {
  return {
    jobId: job.jobId,
    attempt: job.attempt,
    state: job.state,
    botId: extra.botId,
    runUuid: extra.runUuid,
    submit: extra.submit,
    submittedAtMs: job.submittedAtMs,
    startedAtMs: job.startedAtMs,
    lastEventAtMs: job.lastEventAtMs,
    progress: job.progress ? job.progress.slice(0, 300) : null,
    failure: job.failure ? job.failure.slice(0, 200) : null,
    seen: [...job.seen].slice(-100),
    limitations: job.limitations.slice(0, 10).map((l) => l.slice(0, 200)),
    removedLinks: job.removedLinks.slice(0, 10),
    // Metadata only: attachment storage belongs to the attachments stream.
    artifacts: job.artifacts.map((a) => ({
      name: a.name,
      mime: a.mime,
      sha256: a.sha256,
      bytes: a.bytes,
    })),
  };
}

function restore(s: StoredJob): RelayJob {
  const job = newJob(s.jobId);
  job.attempt = s.attempt;
  job.state = s.state;
  job.submittedAtMs = s.submittedAtMs;
  job.startedAtMs = s.startedAtMs;
  job.lastEventAtMs = s.lastEventAtMs;
  job.progress = s.progress;
  job.failure = s.failure;
  job.seen = new Set(s.seen);
  job.limitations = [...s.limitations];
  job.removedLinks = [...s.removedLinks];
  return job;
}

function refsOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function storedJobOf(refs: Record<string, unknown>): StoredJob | null {
  const r = refs.relay;
  return r && typeof r === 'object' && typeof (r as StoredJob).jobId === 'string'
    ? (r as StoredJob)
    : null;
}

async function relayCounts(db: DbClient, organizationId: string, nowMs: number) {
  const [today, inFlight] = await Promise.all([
    db.coreExecution.count({
      where: { organizationId, engine: RELAY_ENGINE, startedAt: { gte: new Date(nowMs - DAY_MS) } },
    }),
    db.coreExecution.count({ where: { organizationId, engine: RELAY_ENGINE, status: 'running' } }),
  ]);
  return { today, inFlight };
}

/**
 * Decide whether this turn goes to a Grok Bot. Anything short of a fully configured, allowed,
 * in-limit, read/draft-only turn stays with Core (the existing worker ask).
 */
export async function planRelay(
  db: DbClient,
  runtime: Runtime,
  input: {
    organizationId: string;
    message: string;
    decision: RouteDecision;
    ownerAuthenticated: boolean;
  },
  env: RelayEnv = process.env,
  nowMs: number = Date.now(),
): Promise<RelayPlan> {
  if (!isRelayEnabled(env)) return { kind: 'core', reason: 'relay_disabled' };
  const callbackUrl = httpsUrl(env.ROCKET_RELAY_CALLBACK_URL);
  if (!callbackUrl || (env.ROCKET_RELAY_CALLBACK_SECRET ?? '').length < RELAY_CALLBACK_SECRET_MIN) {
    return { kind: 'core', reason: 'callback_not_configured' };
  }
  await sweepOrganization(db, runtime, input.organizationId, nowMs);
  const counts = await relayCounts(db, input.organizationId, nowMs);
  const gate = checkRelayGate({
    ownerAuthenticated: input.ownerAuthenticated,
    organizationId: input.organizationId,
    allowedOrganizations: env.CORE_G1_RELAY_ORGS,
    decision: input.decision,
    jobsTodayForOrganization: counts.today,
    jobsInFlightForOrganization: counts.inFlight,
    limits: relayLimitsFromEnv(env),
  });
  if (!gate.ok) return { kind: 'core', reason: gate.reason };
  const folders = input.decision.route === 'assistant' ? input.decision.folders : [];
  const choice = chooseBot(configuredRelayBots(env), folders, null);
  if (choice.kind !== 'bot') return { kind: 'core', reason: choice.reason };
  const resolved = resolveRelayEndpoint(choice.bot, env);
  if (!resolved.ok) return { kind: 'core', reason: resolved.reason };
  return {
    kind: 'relay',
    bot: choice.bot,
    endpoint: resolved.endpoint,
    callbackUrl,
    instructions: selectInstructions(
      input.message,
      input.decision,
      folders,
      RELAY_INSTRUCTION_BUDGET,
    ),
  };
}

/** Earlier turns, newest first (as recentConversationTurns returns them), to relay context. */
export function relayTurns(recent: readonly ContextTurn[]): RelayContextTurn[] {
  return [...recent]
    .reverse()
    .map((t) => ({ requestId: t.requestId, owner: t.message, rocket: t.answer }));
}

/**
 * Record the relay turn, then make exactly one webhook POST outside the transaction.
 * Returns false when another replay already took the turn.
 */
export async function startRelayTurn(
  db: DbClient,
  runtime: Runtime,
  input: {
    organizationId: string;
    actorId: string;
    requestId: string;
    correlationId: string | null;
    message: string;
    recent: readonly ContextTurn[];
    plan: Extract<RelayPlan, { kind: 'relay' }>;
    /** Capabilities of the route decision, used to decide whether return slots are reserved. */
    capabilities?: readonly string[];
  },
  nowMs: number = Date.now(),
): Promise<boolean> {
  const { plan } = input;
  const actor = { organizationId: input.organizationId, actorId: input.actorId };
  // Attachments (ATTACHMENTS_ENABLED, default off): the turn's files go out as signed links,
  // and photo-edit turns get one upload slot per owner photo for the edited file.
  let inputs: RelayInputRef[] = [];
  const returns: RelayReturnRef[] = [];
  const storage = isAttachmentsEnabled() ? getAttachmentStorage() : null;
  if (storage) {
    try {
      const files = await relayOutboundFiles(db, storage, actor, input.requestId, new Date(nowMs));
      inputs = files.map((f) => ({
        attachmentId: f.attachmentId,
        mime: f.contentType,
        bytes: f.byteSize,
        url: f.url,
      }));
      if ((input.capabilities ?? []).includes('photo-edit')) {
        // Default off. When enabled, Core stores a conventional enhancement and does not
        // ask the relay bot for an edited file. A failed local run falls back to the
        // existing return slots so the current photo-edit path still works.
        let conventionalStored = false;
        if (isConventionalPhotoEnhanceEnabled()) {
          try {
            const local = await runConventionalPhotoEdit(db, storage, actor, {
              requestId: input.requestId,
              now: new Date(nowMs),
            });
            conventionalStored = (local?.stored ?? 0) > 0 && (local?.failed ?? 0) === 0;
          } catch {
            conventionalStored = false;
          }
        }
        if (!conventionalStored) {
          for (const f of files.filter((x) => x.contentType.startsWith('image/'))) {
            const slot = await reserveRelayReturn(db, storage, actor, {
              requestId: input.requestId,
              producer: 'photo-edit:' + plan.bot.id,
              derivedFromId: f.attachmentId,
              fileName: 'edited-' + f.fileName.replace(/\.[^.]+$/, '') + '.jpg',
              now: new Date(nowMs),
            });
            returns.push({
              attachment_id: slot.attachmentId,
              upload_url: slot.uploadUrl,
              upload_token: slot.uploadToken,
              expires_at: slot.expiresAt,
              derived_from: f.attachmentId,
            });
          }
        }
      }
    } catch {
      // Files are best effort: the text job still goes out.
      inputs = [];
      returns.length = 0;
    }
  }
  const { payload, includedContext } = buildJobPayload({
    jobId: input.requestId,
    attempt: 1,
    task: input.message,
    turns: relayTurns(input.recent),
    callbackUrl: plan.callbackUrl,
    instructions: plan.instructions.block,
    inputs,
    returns,
  });
  const digest = sha256Hex(JSON.stringify(payload));
  const job = newJob(input.requestId);
  const baseRefs = {
    conversationRequestIds: includedContext,
    instructionExcerpts: [...plan.instructions.sections],
    g1Route: 'assistant',
  };
  let executionId: string | null = null;
  await db.$transaction(async (tx) => {
    const running = await runtime.markCoreRequestStatus(
      tx,
      input.organizationId,
      input.requestId,
      'running',
      {
        onlyIfCurrentStatus: 'pending',
      },
    );
    if (running.status !== 'running') return;
    const execution = await runtime.createCoreExecution(tx, {
      requestId: input.requestId,
      organizationId: input.organizationId,
      method: 'browser-ai',
      engine: RELAY_ENGINE,
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(nowMs),
      modelProvider: RELAY_PROVIDER,
      modelId: plan.bot.id,
      contextDigest: digest,
      contextRefs: {
        ...baseRefs,
        relay: { ...store(job, { botId: plan.bot.id, runUuid: null, submit: 'pending' }) },
        ...(returns.length > 0 ? { relayReturns: returns.map((r) => r.attachment_id) } : {}),
      },
    });
    executionId = execution.id;
    await tx.$executeRawUnsafe(
      'INSERT INTO "execution_task_queue" ("id", "organization_id", "task_id", "capability_id", ' +
        '"provider", "model_id", "turns", "status", "updated_at") VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::timestamptz)',
      'qr_' + input.requestId,
      input.organizationId,
      input.requestId,
      RELAY_QUEUE_CAPABILITY,
      RELAY_PROVIDER,
      plan.bot.id,
      JSON.stringify([step6Turn(OWNER_PREFIX + input.message)]),
      RELAY_QUEUE_STATUS,
      new Date(nowMs).toISOString(),
    );
    await runtime.createCoreAuditEvent(tx, {
      organizationId: input.organizationId,
      actorKind: 'system',
      ownerId: input.actorId,
      action: 'relay_enqueued',
      outcome: 'recorded',
      requestId: input.requestId,
      executionId: execution.id,
      correlationId: input.correlationId,
      note:
        'Ask relayed to Grok Bot ' +
        plan.bot.id +
        '. Context: ' +
        includedContext.length +
        ' earlier turn(s), ' +
        payload.context.length +
        ' characters; excerpts ' +
        (plan.instructions.sections.join(',') || 'none') +
        '; digest ' +
        digest +
        '.',
    });
  });
  if (!executionId) return false;
  const outcome = await submitRelayJob(plan.endpoint, payload, transportOverride ?? fetchTransport);
  job.state = outcome.kind === 'rejected' ? 'failed' : 'submitted';
  job.submittedAtMs = nowMs;
  if (outcome.kind === 'rejected') job.failure = 'webhook_rejected_' + outcome.status;
  const stored = store(job, {
    botId: plan.bot.id,
    runUuid: outcome.kind === 'accepted' ? outcome.runUuid : null,
    submit: outcome.kind,
  });
  await db.$transaction(async (tx) => {
    const execution = await tx.coreExecution.findFirst({
      where: { id: executionId!, organizationId: input.organizationId },
    });
    const refs = refsOf(execution?.contextRefs);
    const current = storedJobOf(refs);
    // A callback can arrive before this write. Keep its state and only add the submit result.
    const merged: StoredJob =
      current && current.state !== 'queued'
        ? { ...current, runUuid: stored.runUuid, submit: stored.submit, submittedAtMs: nowMs }
        : stored;
    await tx.coreExecution.update({
      where: { id: executionId! },
      data: { contextRefs: { ...refs, relay: { ...merged } } as never },
    });
    await runtime.createCoreAuditEvent(tx, {
      organizationId: input.organizationId,
      actorKind: 'system',
      ownerId: null,
      action: 'relay_submitted',
      outcome: outcome.kind,
      requestId: input.requestId,
      executionId: executionId!,
      correlationId: input.correlationId,
      note: redactRelaySecrets(
        outcome.kind === 'rejected'
          ? 'Webhook refused the job (HTTP ' + outcome.status + '). Not resent.'
          : outcome.kind === 'unknown'
            ? 'Webhook result unknown; not resent. Waiting for a callback or the timeout.'
            : 'Webhook accepted the job.',
      ),
    });
    if (outcome.kind === 'rejected') {
      await finalize(tx, runtime, input.organizationId, input.requestId, executionId!, job, nowMs);
    }
  });
  return true;
}

function clipAnswer(text: string): string {
  return text.length > RELAY_ANSWER_MAX ? text.slice(0, RELAY_ANSWER_MAX - 1) + '…' : text;
}

function draftSummary(draft: unknown): string {
  if (typeof draft === 'string') return draft;
  try {
    return JSON.stringify(draft);
  } catch {
    return '';
  }
}

/** Close the execution and the request once the job is terminal; record the answer the owner sees. */
async function finalize(
  tx: Tx,
  runtime: Runtime,
  organizationId: string,
  requestId: string,
  executionId: string,
  job: RelayJob,
  nowMs: number,
): Promise<void> {
  const execution = await tx.coreExecution.findFirst({
    where: { id: executionId, organizationId },
  });
  if (!execution || (execution.status !== 'running' && execution.status !== 'awaiting_approval'))
    return;
  let answer: string | null = null;
  if (job.state === 'completed' && job.answer) {
    answer =
      job.answer + (job.limitations.length ? '\n\nLimits: ' + job.limitations.join('; ') : '');
  } else if (job.state === 'needs_owner') {
    answer =
      'Grok Bot prepared a draft that needs your approval. Nothing was sent or published.\n\n' +
      draftSummary(job.draft);
  }
  if (answer) {
    await runtime.createCoreAuditEvent(tx, {
      organizationId,
      actorKind: 'system',
      ownerId: null,
      action: 'step6_answer',
      outcome: 'recorded',
      requestId,
      executionId,
      correlationId: null,
      note: clipAnswer(redactRelaySecrets(answer)),
    });
  }
  const ok = job.state === 'completed' || job.state === 'needs_owner';
  const status = ok ? 'completed' : job.state === 'cancelled' ? 'cancelled' : 'failed';
  await runtime.finishCoreExecution(tx, {
    organizationId,
    executionId,
    status,
    completedAt: new Date(nowMs),
    durationMs: Math.max(0, nowMs - execution.startedAt.getTime()),
    outcomeKind:
      job.state === 'needs_owner' ? 'relay_approval_required' : ok ? 'relay_answer' : null,
    verificationReference: null,
    errorClass: ok ? null : job.state === 'timed_out' ? 'relay_timeout' : 'relay_' + job.state,
    stepCount: 0,
    attempt: job.attempt,
    isRetry: false,
  });
  await runtime.markCoreRequestStatus(tx, organizationId, requestId, status, {
    onlyIfCurrentStatus: 'running',
  });
}

/** Timeout sweep for one organization's open relay jobs (no start in 3 min, no progress in 10). */
export async function sweepOrganization(
  db: DbClient,
  runtime: Runtime,
  organizationId: string,
  nowMs: number = Date.now(),
): Promise<number> {
  const open = await db.coreExecution.findMany({
    where: { organizationId, engine: RELAY_ENGINE, status: 'running' },
    take: 20,
  });
  let swept = 0;
  for (const execution of open) {
    const refs = refsOf(execution.contextRefs);
    const stored = storedJobOf(refs);
    if (!stored) continue;
    const job = restore(stored);
    if (!sweepTimeouts(job, nowMs)) continue;
    swept += 1;
    await db.$transaction(async (tx) => {
      await tx.coreExecution.update({
        where: { id: execution.id },
        data: { contextRefs: { ...refs, relay: { ...store(job, stored) } } as never },
      });
      await runtime.createCoreAuditEvent(tx, {
        organizationId,
        actorKind: 'system',
        ownerId: null,
        action: 'relay_timeout',
        outcome: 'recorded',
        requestId: execution.requestId,
        executionId: execution.id,
        correlationId: null,
        note: 'Relay job timed out: ' + (job.failure ?? 'timeout') + '.',
      });
      await finalize(tx, runtime, organizationId, execution.requestId, execution.id, job, nowMs);
    });
  }
  if (isAttachmentsEnabled()) {
    const storage = getAttachmentStorage();
    if (storage)
      await expireRelayReturns(db, storage, organizationId, new Date(nowMs)).catch(() => 0);
  }
  return swept;
}

export interface CallbackResult {
  readonly status: number;
  readonly body: { readonly outcome: string };
}

/**
 * Receiver for routine callbacks. Shared secret in X-Rocket-Relay-Secret (constant-time),
 * strict parsing, only correlation ids Rocket issued, duplicates ignored, first terminal wins.
 */
export async function handleRelayCallback(
  db: DbClient,
  runtime: Runtime,
  input: { raw: string; secretHeader: string | null },
  env: RelayEnv = process.env,
  nowMs: number = Date.now(),
): Promise<CallbackResult> {
  if (!isRelayEnabled(env)) return { status: 404, body: { outcome: 'not_found' } };
  const secret = env.ROCKET_RELAY_CALLBACK_SECRET ?? '';
  if (secret.length < RELAY_CALLBACK_SECRET_MIN)
    return { status: 503, body: { outcome: 'not_configured' } };
  if (!input.secretHeader || !constantTimeEqual(input.secretHeader, secret)) {
    return { status: 401, body: { outcome: 'unauthorized' } };
  }
  const parsed = parseCallback(input.raw);
  if (!parsed.ok) return { status: 400, body: { outcome: parsed.reason } };
  const ev = parsed.event;
  const jobId = ev.correlationId.split('.')[0] ?? '';
  const found = await db.coreExecution.findFirst({
    where: { requestId: jobId, engine: RELAY_ENGINE },
    orderBy: { startedAt: 'desc' },
  });
  if (!found || !storedJobOf(refsOf(found.contextRefs)))
    return { status: 404, body: { outcome: 'unknown_job' } };
  let outcome = 'unknown_job';
  let pending: { job: RelayJob; stored: StoredJob; organizationId: string } | null = null;
  const deferFiles =
    isAttachmentsEnabled() &&
    ev.event === 'final' &&
    (ev.artifacts.length > 0 || ev.slotArtifacts.length > 0);
  await db.$transaction(async (tx) => {
    // Serialize callbacks for one job.
    await tx.$queryRawUnsafe(
      'SELECT "id" FROM "core_execution" WHERE "id" = $1 FOR UPDATE',
      found.id,
    );
    const execution = await tx.coreExecution.findFirst({ where: { id: found.id } });
    if (!execution) return;
    const refs = refsOf(execution.contextRefs);
    const stored = storedJobOf(refs);
    if (!stored) return;
    const job = restore(stored);
    const wasTerminal = isTerminal(job.state);
    outcome = applyCallback(job, ev, nowMs);
    if (outcome === 'applied' || outcome === 'duplicate' || outcome === 'ignored_terminal') {
      await tx.coreExecution.update({
        where: { id: execution.id },
        data: { contextRefs: { ...refs, relay: { ...store(job, stored) } } as never },
      });
    }
    await runtime.createCoreAuditEvent(tx, {
      organizationId: execution.organizationId,
      actorKind: 'system',
      ownerId: null,
      action: 'relay_event',
      outcome,
      requestId: execution.requestId,
      executionId: execution.id,
      correlationId: null,
      note: ev.event + ' seq ' + ev.seq + ': ' + outcome + '.',
    });
    if (outcome === 'applied' && !wasTerminal && isTerminal(job.state)) {
      if (deferFiles && job.state === 'completed') {
        // Record returned files before the turn is presented as completed.
        pending = { job, stored, organizationId: execution.organizationId };
        return;
      }
      await finalize(
        tx,
        runtime,
        execution.organizationId,
        execution.requestId,
        execution.id,
        job,
        nowMs,
      );
    }
  });
  if (pending) {
    const p = pending as { job: RelayJob; stored: StoredJob; organizationId: string };
    const rejected = await recordReturnedFiles(
      db,
      p.organizationId,
      found.requestId,
      p.stored.botId,
      ev,
      refsOf(found.contextRefs),
    );
    if (rejected > 0) {
      p.job.limitations = [
        ...p.job.limitations,
        rejected + ' returned file(s) were not accepted.',
      ].slice(0, 10);
    }
    await db.$transaction(async (tx) => {
      if (rejected > 0) {
        const execution = await tx.coreExecution.findFirst({ where: { id: found.id } });
        const refs = refsOf(execution?.contextRefs);
        await tx.coreExecution.update({
          where: { id: found.id },
          data: { contextRefs: { ...refs, relay: { ...store(p.job, p.stored) } } as never },
        });
      }
      await finalize(tx, runtime, p.organizationId, found.requestId, found.id, p.job, nowMs);
    });
  }
  return {
    status: outcome === 'unknown_job' || outcome === 'wrong_attempt' ? 404 : 200,
    body: { outcome },
  };
}

/**
 * Store the files a bot returned on the delegating turn. The actor is the request's own actor,
 * never a value from the callback. Slot returns must name a slot reserved for this job.
 * Returns how many files were rejected.
 */
async function recordReturnedFiles(
  db: DbClient,
  organizationId: string,
  requestId: string,
  botId: string,
  ev: {
    artifacts: readonly { name: string; contentBase64: string; sha256: string }[];
    slotArtifacts: readonly { attachmentId: string; sha256: string | null }[];
  },
  refs: Record<string, unknown>,
): Promise<number> {
  const storage = getAttachmentStorage();
  if (!storage) return ev.artifacts.length + ev.slotArtifacts.length;
  const request = await db.coreRequest.findFirst({
    where: { id: requestId, organizationId },
    select: { actorId: true },
  });
  if (!request) return ev.artifacts.length + ev.slotArtifacts.length;
  const actor = { organizationId, actorId: request.actorId };
  const reserved = Array.isArray(refs.relayReturns)
    ? (refs.relayReturns as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  let rejected = 0;
  for (const a of ev.artifacts) {
    try {
      await recordInlineRelayReturn(db, storage, actor, {
        requestId,
        producer: 'relay-return:' + botId,
        bytes: new Uint8Array(Buffer.from(a.contentBase64, 'base64')),
        fileName: a.name,
        sha256: a.sha256,
      });
    } catch {
      rejected += 1;
    }
  }
  for (const a of ev.slotArtifacts) {
    if (!reserved.includes(a.attachmentId)) {
      rejected += 1;
      continue;
    }
    try {
      await completeRelayReturn(db, storage, actor, {
        attachmentId: a.attachmentId,
        sha256: a.sha256,
      });
    } catch {
      rejected += 1;
    }
  }
  return rejected;
}
