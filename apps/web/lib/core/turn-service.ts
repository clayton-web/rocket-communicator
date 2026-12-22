import { pathToFileURL } from 'node:url';

import type { CoreHistoryCursor, CoreStatus, DbClient } from '@aicaa/db';

import { loadCoreIndex } from './core-db';

import { resolveTracedRuntimePath } from '@/lib/db/db-runtime-entry';
import { getDb } from '@/lib/db/server';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { logOperationalFailure } from '@/lib/observability/failure';
import { getCorrelationId } from '@/lib/observability/request-context';

const importTracedRuntime = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<typeof import('@aicaa/db/runtime')>;

async function coreRuntime() {
  const bridged = await loadDbRuntime();
  if (typeof (bridged as { createCoreRequest?: unknown }).createCoreRequest === 'function') {
    return bridged as typeof import('@aicaa/db/runtime');
  }
  // The traced bridge re-exports only the pre-Core bindings. Core functions are on the
  // same runtime file; load that file when the bridge does not surface them.
  return importTracedRuntime(pathToFileURL(resolveTracedRuntimePath()).href);
}

import { confirmAndContinue, rejectAndStop, runObjectiveTurn } from './ai-turn';
import {
  ASK_ANCESTOR_WALK,
  ASK_MODEL,
  askDescription,
  assembleAskPrompt,
  isAskDescription,
  readConversation,
  recentConversationTurns,
  requestTextRetained,
  resolveFollowUpParent,
  type ChainPorts,
  type ConversationPage,
} from './ask';
import {
  CONVERSATION_V2_ANCESTOR_WALK,
  CONVERSATION_V2_CONTEXT_TURNS,
  assembleConversationV2,
  conversationV2Enabled,
} from './conversation-v2';
import {
  assembleG1AskPrompt,
  G1_CONTEXT_CANDIDATES,
  g1AuditNote,
  isG1UnifiedEnabled,
} from './g1/assemble';
import { isG1LearningEnabled } from './g1/learning';
import {
  applyLearningTurn,
  knowledgeRefsPresentInQueued,
  learningPromptSuffix,
  v2InstructionsFromKnowledge,
} from './g1/knowledge';
import {
  STEP6_CONVERSATION_CAPABILITY,
  STEP6_OBJECTIVE_CAP,
  insertStep6Cancel,
  insertStep6Prompt,
  insertStep6Task,
  latestStep6Answer,
} from './step6-queue';
import { loadPreparedOwnerCopy } from './s2-owner-store';
import { sha256Hex } from './digest';
import { executeSyntheticPage } from './playwright-adapter';
import { isCoreEnabled } from './flag';
import { isRelayEnabled } from './relay/access';
import { readExecutionAvailability, type ExecutionAvailability } from './execution-availability';
import {
  handleRelayCallback,
  planRelay,
  RELAY_ENGINE,
  startRelayTurn,
  sweepOrganization,
  type CallbackResult,
} from './relay/service';
import { routeTurn } from './g1/policy';
import {
  AI_BROWSER_BUDGET,
  buildCoreReport,
  buildUsageRows,
  coordinate,
  deriveRunVisibility,
  type AgentCapability,
  type CoreReport,
  type CoordinatorResult,
  type ExecutionBudget,
  type ExecutorObservation,
  type VerifierObservation,
} from './rules';
import { verifySyntheticPage } from './verifier';
import { CORE_CAPABILITY_REGISTRY, selectCapability, SYNTHETIC_PAGE_READ } from './workflows';

export type TurnKind = 'run' | 'report' | 'cancel' | 'ask';

export interface TurnCommand {
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  kind: TurnKind;
  targetUrl?: string;
  capabilityId?: string;
  objective?: string;
  parentRequestId?: string | null;
  from?: string;
  to?: string;
  /** Owner's free-form message. Required for kind ask. */
  message?: string;
  /** Attachments named by this ask; associated before a relay job is sent so it can list them. */
  attachmentIds?: readonly string[];
}

export interface TurnPresentation {
  requestId: string;
  status: CoreStatus;
  workflowId: string;
  derivedDescription: string;
  created: boolean;
  verificationReference: string | null;
  outcomeKind: string | null;
  errorClass: string | null;
  isRetry: boolean;
  attempt: number | null;
  result: CoreReport | { verificationReference: string | null; outcomeKind: string | null } | null;
  pendingApproval?: {
    approvalId: string;
    summary: string;
    expiresAt: string;
    actionHash: string;
  } | null;
  spend?: {
    /** Amount the spend ceilings count, including settled worst-case reservations. */
    committed: number;
    /** Settled actual usage cost. */
    calculated: number;
    /** Same as committed, named for what it is. Never add it to calculated. */
    countedAgainstCeiling?: number;
    measurementClass: string;
  } | null;
  /** Ask turns: the parent this turn was linked to after cancelled turns were passed over. */
  parentRequestId?: string | null;
  visibility: {
    waitingForApproval: boolean;
    unresolved: boolean;
    detail: string | null;
    externalAction: 'unknown' | 'none_recorded' | 'recorded';
  };
  history: {
    items: Array<{ id: string; status: string; workflowId: string; createdAt: string }>;
    nextCursor: CoreHistoryCursor | null;
  };
  /** Step 6 answer text, once the worker has recorded it. */
  answer?: string;
  /**
   * Present only while an execution-host request is waiting because the worker is
   * unavailable or intentionally stopped. Relay turns never carry this field.
   */
  executionAvailability?: ExecutionAvailability;
}

function capabilityIdFor(kind: TurnKind): string {
  if (kind === 'run') return SYNTHETIC_PAGE_READ.id;
  if (kind === 'ask') return STEP6_CONVERSATION_CAPABILITY;
  return kind;
}

function fingerprint(
  command: TurnCommand,
  capability: AgentCapability,
): { workflowId: string; workflowVersion: string; derivedDescription: string } {
  if (command.kind === 'run') {
    const digest = sha256Hex(command.targetUrl ?? '');
    return {
      workflowId: capability.id,
      workflowVersion: capability.version,
      derivedDescription: `${capability.id} v${capability.version}; target ${digest}`,
    };
  }
  if (command.kind === 'report') {
    return {
      workflowId: capability.id,
      workflowVersion: capability.version,
      derivedDescription: `${capability.id} v${capability.version}; from ${command.from}; to ${command.to}`,
    };
  }
  return {
    workflowId: capability.id,
    workflowVersion: capability.version,
    derivedDescription: `${capability.id} v${capability.version}; parent ${command.parentRequestId ?? 'none'}`,
  };
}

async function historyFor(db: DbClient, organizationId: string) {
  const { listCoreRequests } = await coreRuntime();
  const page = await listCoreRequests(db, organizationId, { limit: 20 });
  return {
    items: page.items.map((item) => ({
      id: item.id,
      status: item.status,
      workflowId: item.workflowId,
      createdAt: item.createdAt.toISOString(),
    })),
    nextCursor: page.nextCursor,
  };
}

async function present(
  db: DbClient,
  organizationId: string,
  requestId: string,
  created: boolean,
  result: TurnPresentation['result'],
): Promise<TurnPresentation> {
  const { getCoreExecutionForRequest, getCoreRequest } = await coreRuntime();
  let request = await getCoreRequest(db, organizationId, requestId);
  let execution = await getCoreExecutionForRequest(db, organizationId, requestId);
  if (execution?.engine === RELAY_ENGINE && execution.status === 'running') {
    // Relay jobs without a callback in time are closed when the owner next looks.
    if ((await sweepOrganization(db, await coreRuntime(), organizationId)) > 0) {
      request = await getCoreRequest(db, organizationId, requestId);
      execution = await getCoreExecutionForRequest(db, organizationId, requestId);
    }
  }
  const approval =
    request.workflowId === 'synthetic-ai-browse' || request.status === 'awaiting_approval'
      ? await (await loadCoreIndex()).findLatestCoreApproval(db, organizationId, requestId)
      : null;
  const visibility = deriveRunVisibility({
    nowMs: Date.now(),
    requestStatus: request.status as CoreStatus,
    executionStatus: (execution?.status as CoreStatus | undefined) ?? null,
    startedAtMs: execution?.startedAt ? execution.startedAt.getTime() : null,
    maxDurationMs: AI_BROWSER_BUDGET.maxDurationMs,
    approval: approval
      ? { decision: approval.decision, expiresAtMs: approval.expiresAt.getTime() }
      : null,
    consequentialExecuted: approval?.decision === 'approved',
  });
  // Past the 90-day retention period (and not on hold) the answer is not shown.
  const answer =
    request.workflowId === STEP6_CONVERSATION_CAPABILITY &&
    (await requestTextRetained(db, organizationId, request))
      ? await latestStep6Answer(db, organizationId, requestId)
      : null;
  const executionAvailability = await readExecutionAvailability(db, {
    organizationId,
    requestId,
    requestStatus: request.status,
    engine: execution?.engine ?? null,
  });
  const base = {
    requestId: request.id,
    status: request.status as CoreStatus,
    workflowId: request.workflowId,
    derivedDescription: request.derivedDescription,
    created,
    verificationReference: execution?.verificationReference ?? null,
    outcomeKind: execution?.outcomeKind ?? null,
    errorClass: execution?.errorClass ?? null,
    isRetry: execution?.isRetry ?? false,
    attempt: execution?.attempt ?? null,
    result,
    visibility,
    history: await historyFor(db, organizationId),
    ...(answer ? { answer } : {}),
    ...(executionAvailability ? { executionAvailability } : {}),
  };
  if (isAskDescription(request.derivedDescription)) {
    const askSpend = execution
      ? await (await loadCoreIndex()).summarizeCoreSpend(db, organizationId, execution.id)
      : null;
    const askPresentation = {
      ...base,
      parentRequestId: request.parentId ?? null,
      ...(askSpend ? { spend: askSpend } : {}),
    };
    // An ask (or a delegated step6 turn in the same thread) that is waiting for the owner
    // still carries its pending approval, so clients can show and reject it inline.
    if (!visibility.waitingForApproval) {
      return askPresentation;
    }
    const askPending = await (
      await loadCoreIndex()
    ).findPendingApproval(db, organizationId, requestId);
    if (!askPending) {
      return askPresentation;
    }
    const askPrepared = await loadPreparedOwnerCopy(db, organizationId, requestId);
    return {
      ...askPresentation,
      pendingApproval: {
        approvalId: askPending.id,
        summary: askPending.summary,
        expiresAt: askPending.expiresAt.toISOString(),
        actionHash: askPending.actionHash,
        ...(askPrepared
          ? {
              s2: {
                actionId: askPrepared.actionId,
                method: askPrepared.method,
                url: askPrepared.url,
                host: askPrepared.host,
                bodySha256: askPrepared.bodySha256,
                contentType: askPrepared.contentType,
                cookieSha256: askPrepared.cookieSha256,
                cost: askPrepared.cost,
                digest: askPrepared.digest,
                expiresAtEpochMs: askPrepared.expiresAtEpochMs,
                nonce: askPrepared.nonce,
              },
            }
          : {}),
      },
    };
  }
  if (request.workflowId !== 'synthetic-ai-browse' && !visibility.waitingForApproval) {
    return base;
  }
  const pending = visibility.waitingForApproval
    ? await (await loadCoreIndex()).findPendingApproval(db, organizationId, requestId)
    : null;
  const spend = execution
    ? await (await loadCoreIndex()).summarizeCoreSpend(db, organizationId, execution.id)
    : null;
  const prepared = pending ? await loadPreparedOwnerCopy(db, organizationId, requestId) : null;
  return {
    ...base,
    ...(pending
      ? {
          pendingApproval: {
            approvalId: pending.id,
            summary: pending.summary,
            expiresAt: pending.expiresAt.toISOString(),
            actionHash: pending.actionHash,
            ...(prepared
              ? {
                  s2: {
                    actionId: prepared.actionId,
                    method: prepared.method,
                    url: prepared.url,
                    host: prepared.host,
                    bodySha256: prepared.bodySha256,
                    contentType: prepared.contentType,
                    cookieSha256: prepared.cookieSha256,
                    cost: prepared.cost,
                    digest: prepared.digest,
                    expiresAtEpochMs: prepared.expiresAtEpochMs,
                    nonce: prepared.nonce,
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(spend ? { spend } : {}),
  };
}

export interface TurnPorts {
  db?: DbClient;
  execute?: (
    workflow: Parameters<typeof executeSyntheticPage>[0],
    input: { targetUrl: string },
    budget: ExecutionBudget,
  ) => Promise<ExecutorObservation>;
  verify?: (input: {
    targetUrl: string;
    budget: ExecutionBudget;
  }) => Promise<VerifierObservation | null>;
  registry?: readonly AgentCapability[];
  planner?: (prompt: string) => Promise<unknown> | unknown;
  sessionFor?: (
    targetUrl: string,
  ) =>
    | import('./ai-browser-adapter').BrowserSession
    | Promise<import('./ai-browser-adapter').BrowserSession>;
  prices?: Readonly<Record<string, import('./rules').ModelPrice>>;
  modelProvider?: string;
  modelId?: string;
  approvalTtlMs?: number;
  now?: () => Date;
  liveEndpoint?: string | null;
}

function withContext(note: string, decision: CoordinatorResult): string {
  if (!decision.contextDigest) return note;
  return `${note} assembled-context ${decision.contextDigest}`;
}

async function settleInterruptedRun(
  db: DbClient,
  runtime: Pick<
    Awaited<ReturnType<typeof coreRuntime>>,
    'createCoreAuditEvent' | 'finishCoreExecution' | 'markCoreRequestStatus'
  >,
  input: {
    organizationId: string;
    actorId: string;
    requestId: string;
    executionId: string | null;
    correlationId: string | null;
  },
): Promise<void> {
  try {
    const settled = await runtime.markCoreRequestStatus(
      db,
      input.organizationId,
      input.requestId,
      'outcome_uncertain',
      { onlyIfCurrentStatus: 'running' },
    );
    if (settled.status !== 'outcome_uncertain') {
      return;
    }
    if (input.executionId) {
      await runtime.finishCoreExecution(db, {
        organizationId: input.organizationId,
        executionId: input.executionId,
        status: 'outcome_uncertain',
        completedAt: new Date(),
        durationMs: 0,
        outcomeKind: 'outcome_uncertain',
        verificationReference: null,
        errorClass: 'interrupted',
        stepCount: 0,
        attempt: 1,
        isRetry: false,
      });
    }
    await runtime.createCoreAuditEvent(db, {
      organizationId: input.organizationId,
      actorKind: 'system',
      ownerId: input.actorId,
      action: 'execution_interrupted',
      outcome: 'outcome_uncertain',
      requestId: input.requestId,
      executionId: input.executionId,
      correlationId: input.correlationId,
      note: 'The run ended with an unexpected error before its outcome was recorded. The outcome is uncertain.',
    });
  } catch (recoveryError) {
    logOperationalFailure(recoveryError, {
      operation: 'core.turn.interrupted_run_recovery',
      force: true,
    });
  }
}

async function recordSelectionRefusal(
  db: DbClient,
  runtime: Awaited<ReturnType<typeof coreRuntime>>,
  command: TurnCommand,
  failure: string,
  correlationId: string | null,
): Promise<TurnPresentation> {
  const {
    createCoreAuditEvent,
    createCoreExecution,
    createCoreRequest,
    createCoreUsageRecords,
    finishCoreExecution,
    markCoreRequestStatus,
  } = runtime;
  const attemptedId = capabilityIdFor(command.kind);
  const created = await createCoreRequest(db, {
    organizationId: command.organizationId,
    actorId: command.actorId,
    source: 'owner',
    derivedDescription: `${attemptedId} v1; selection ${failure}`,
    workflowId: attemptedId,
    workflowVersion: '1',
    idempotencyKey: command.idempotencyKey,
    parentId: command.parentRequestId ?? null,
    correlationId,
  });
  if (!created.created) {
    return present(db, command.organizationId, created.record.id, false, null);
  }
  const startedAt = new Date();
  const execution = await createCoreExecution(db, {
    requestId: created.record.id,
    organizationId: command.organizationId,
    method: 'browser-deterministic',
    engine: 'none',
    status: 'running',
    attempt: 1,
    isRetry: false,
    startedAt,
  });
  const finished = await finishCoreExecution(db, {
    organizationId: command.organizationId,
    executionId: execution.id,
    status: 'failed',
    completedAt: startedAt,
    durationMs: 0,
    outcomeKind: failure,
    verificationReference: null,
    errorClass: failure,
    stepCount: 0,
    attempt: 1,
    isRetry: false,
  });
  const usage = buildUsageRows({
    requestId: created.record.id,
    capabilityId: attemptedId,
    capabilityVersion: '1',
    organizationId: command.organizationId,
    actorId: command.actorId,
    durationMs: 0,
    steps: 0,
  });
  await createCoreUsageRecords(
    db,
    usage.map((row) => ({
      executionId: finished.id,
      organizationId: row.organizationId,
      kind: row.kind,
      quantity: row.quantity,
      unit: row.unit,
      costAmount: row.costAmount,
      currency: row.currency,
      pricingVersion: row.pricingVersion,
      measurementClass: row.measurementClass,
    })),
  );
  await markCoreRequestStatus(db, command.organizationId, created.record.id, 'failed');
  await createCoreAuditEvent(db, {
    organizationId: command.organizationId,
    actorKind: 'system',
    ownerId: command.actorId,
    action: 'execution_finished',
    outcome: 'failed',
    requestId: created.record.id,
    executionId: finished.id,
    correlationId,
    note: `Coordinator refused before delegation: ${failure}. No browser was launched.`,
  });
  return present(db, command.organizationId, created.record.id, true, {
    verificationReference: null,
    outcomeKind: failure,
  });
}

export async function performTurn(
  command: TurnCommand,
  options?: TurnPorts,
): Promise<TurnPresentation> {
  if (!isCoreEnabled()) {
    throw new CoreDisabledError();
  }
  const db = options?.db ?? (await getDb());
  const runtime = await coreRuntime();
  const {
    countCoreRequestsInWindow,
    createCoreAuditEvent,
    createCoreExecution,
    createCoreRequest,
    createCoreUsageRecords,
    finishCoreExecution,
    getCoreExecutionForRequest,
    getCoreRequest,
    listCoreExecutionsInWindow,
    listCoreRequests,
    listCoreUsageInWindow,
    markCoreRequestStatus,
  } = runtime;
  const correlationId = getCorrelationId() ?? null;
  const chainPorts = runtime as unknown as ChainPorts;
  if (command.kind === 'cancel') {
    await refuseCancelOfFinishedRequest(db, runtime, command);
  } else if (command.parentRequestId) {
    // A follow-up never links to a cancelled turn or a cancel turn (G4 follow-up 1).
    const resolved = await resolveFollowUpParent(
      db,
      chainPorts,
      command.organizationId,
      command.parentRequestId,
      command.actorId,
    );
    if (!resolved.found) {
      if (command.kind === 'ask') throw new CoreParentNotFoundError();
    } else {
      command = { ...command, parentRequestId: resolved.parentId };
    }
  }
  if (command.kind === 'ask') {
    return performAsk(db, runtime, chainPorts, command, correlationId);
  }
  if (command.kind === 'run' && command.capabilityId === STEP6_CONVERSATION_CAPABILITY) {
    const objective = command.objective?.trim() ?? '';
    if (objective.length === 0) {
      throw new CoreCoordinationError('objective is required');
    }
    let prior: string | null = null;
    if (command.parentRequestId) {
      const parent = await getCoreRequest(db, command.organizationId, command.parentRequestId);
      // Another user's request in the same organization is not found (review F5).
      if (parent.actorId !== command.actorId) throw new CoreRequestNotFoundError();
      if (
        parent.workflowId === STEP6_CONVERSATION_CAPABILITY &&
        (await requestTextRetained(db, command.organizationId, parent))
      ) {
        prior = await latestStep6Answer(db, command.organizationId, parent.id);
      }
    }
    const created = await createCoreRequest(db, {
      organizationId: command.organizationId,
      actorId: command.actorId,
      source: 'owner',
      derivedDescription: `${STEP6_CONVERSATION_CAPABILITY} v1; objective ${sha256Hex(objective)}`,
      workflowId: STEP6_CONVERSATION_CAPABILITY,
      workflowVersion: '1',
      idempotencyKey: command.idempotencyKey,
      parentId: command.parentRequestId ?? null,
      correlationId,
    });
    if (!created.created) {
      return present(db, command.organizationId, created.record.id, false, null);
    }
    await markCoreRequestStatus(db, command.organizationId, created.record.id, 'running');
    const startedAt = new Date();
    await createCoreExecution(db, {
      requestId: created.record.id,
      organizationId: command.organizationId,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt,
      modelProvider: 'openai',
      modelId: 'gpt-6.2-sol',
    });
    await insertStep6Task(db, {
      organizationId: command.organizationId,
      requestId: created.record.id,
      objective,
      priorAnswer: prior,
      now: startedAt,
    });
    return present(db, command.organizationId, created.record.id, true, null);
  }
  if (
    command.capabilityId === 'synthetic-ai-browse' ||
    (command.objective !== undefined && command.capabilityId === undefined) ||
    (command.capabilityId !== undefined && command.capabilityId !== capabilityIdFor(command.kind))
  ) {
    return runObjectiveTurn(
      // Ask turns returned above; this path sees run, report and cancel only.
      { ...command, kind: command.kind as Exclude<TurnKind, 'ask'> },
      {
        db,
        planner: options?.planner,
        sessionFor: options?.sessionFor,
        prices: options?.prices,
        modelProvider: options?.modelProvider,
        modelId: options?.modelId,
        approvalTtlMs: options?.approvalTtlMs,
        now: options?.now,
        registry: options?.registry,
        liveEndpoint: options?.liveEndpoint,
      },
      (requestId, created, result) =>
        present(db, command.organizationId, requestId, created, result),
      correlationId,
    );
  }
  const selected = selectCapability(
    options?.registry ?? CORE_CAPABILITY_REGISTRY,
    capabilityIdFor(command.kind),
    '1',
  );
  if (selected.outcome !== 'selected') {
    return recordSelectionRefusal(db, runtime, command, selected.failure, correlationId);
  }
  const identity = fingerprint(command, selected.capability);
  const created = await createCoreRequest(db, {
    organizationId: command.organizationId,
    actorId: command.actorId,
    source: 'owner',
    derivedDescription: identity.derivedDescription,
    workflowId: identity.workflowId,
    workflowVersion: identity.workflowVersion,
    idempotencyKey: command.idempotencyKey,
    parentId: command.parentRequestId ?? null,
    correlationId,
  });

  if (!created.created) {
    const execution = await getCoreExecutionForRequest(
      db,
      command.organizationId,
      created.record.id,
    );
    let result: TurnPresentation['result'] = null;
    if (created.record.workflowId === 'report') {
      result = await reportFor(db, command);
    } else if (execution?.verificationReference) {
      result = {
        verificationReference: execution.verificationReference,
        outcomeKind: execution.outcomeKind,
      };
    }
    return present(db, command.organizationId, created.record.id, false, result);
  }

  if (command.kind !== 'run') {
    const decision = await coordinate(
      {
        capabilityId: selected.capability.id,
        capabilityVersion: selected.capability.version,
        targetUrl: command.targetUrl ?? null,
        coreEnabled: true,
        projected: {
          steps: 0,
          aiTokens: 0,
          durationMs: 0,
          retries: 0,
          estimatedCostUsd: 0,
        },
        ...(options?.registry ? { registry: options.registry } : {}),
      },
      {
        digest: sha256Hex,
        execute: options?.execute ?? executeSyntheticPage,
        verify: options?.verify ?? ((input) => verifySyntheticPage(input)),
      },
    );

    if (command.kind === 'report') {
      const completed = decision.coreStatus === 'completed';
      const report = completed ? await reportFor(db, command) : null;
      await markCoreRequestStatus(
        db,
        command.organizationId,
        created.record.id,
        decision.coreStatus,
      );
      await createCoreAuditEvent(db, {
        organizationId: command.organizationId,
        actorKind: 'system',
        ownerId: command.actorId,
        action: 'report_completed',
        outcome: 'recorded',
        requestId: created.record.id,
        executionId: null,
        correlationId,
        note: withContext('Deterministic Core report. Tokens and cost are unavailable.', decision),
      });
      return present(db, command.organizationId, created.record.id, true, report);
    }

    if (command.kind === 'cancel') {
      if (decision.coreStatus === 'completed' && command.parentRequestId) {
        try {
          await (
            await loadCoreIndex()
          ).closeCancelledRun(db, {
            organizationId: command.organizationId,
            requestId: command.parentRequestId,
            now: new Date(),
          });
        } catch (error) {
          if (!runtime.isPersistenceError(error) || error.code !== 'NOT_FOUND') {
            throw error;
          }
        }
        try {
          const parent = await getCoreRequest(db, command.organizationId, command.parentRequestId);
          if (parent.workflowId === STEP6_CONVERSATION_CAPABILITY) {
            await insertStep6Cancel(db, {
              organizationId: command.organizationId,
              requestId: parent.id,
              idempotencyKey: command.idempotencyKey,
              now: new Date(),
            });
          }
        } catch (error) {
          if (!runtime.isPersistenceError(error) || error.code !== 'NOT_FOUND') {
            throw error;
          }
        }
      }
      await markCoreRequestStatus(
        db,
        command.organizationId,
        created.record.id,
        decision.coreStatus,
      );
      await createCoreAuditEvent(db, {
        organizationId: command.organizationId,
        actorKind: 'owner',
        ownerId: command.actorId,
        action: 'cancel_recorded',
        outcome: 'recorded',
        requestId: created.record.id,
        executionId: null,
        correlationId,
        note: withContext('Cancel turn recorded. No browser was launched.', decision),
      });
      return present(db, command.organizationId, created.record.id, true, null);
    }
  }

  await markCoreRequestStatus(db, command.organizationId, created.record.id, 'running');
  let executionId: string | null = null;
  try {
    const startedAt = new Date();
    const runDecision = await coordinate(
      {
        capabilityId: selected.capability.id,
        capabilityVersion: selected.capability.version,
        targetUrl: command.targetUrl ?? null,
        coreEnabled: true,
        projected: {
          steps: 1,
          aiTokens: 0,
          durationMs: 0,
          retries: 0,
          estimatedCostUsd: 0,
        },
        ...(options?.registry ? { registry: options.registry } : {}),
      },
      {
        digest: sha256Hex,
        execute: options?.execute ?? executeSyntheticPage,
        verify: options?.verify ?? ((input) => verifySyntheticPage(input)),
      },
    );

    const execution = await createCoreExecution(db, {
      requestId: created.record.id,
      organizationId: command.organizationId,
      method: 'browser-deterministic',
      engine: runDecision.executorInvoked ? 'playwright-core' : 'none',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt,
    });
    executionId = execution.id;

    const durationMs = runDecision.run.durationMs;
    const usage = buildUsageRows({
      requestId: created.record.id,
      capabilityId: selected.capability.id,
      capabilityVersion: selected.capability.version,
      organizationId: command.organizationId,
      actorId: command.actorId,
      durationMs,
      steps: runDecision.run.steps,
    });
    const marked = await db.$transaction(async (tx) => {
      const finished = await finishCoreExecution(tx, {
        organizationId: command.organizationId,
        executionId: execution.id,
        status: runDecision.coreStatus,
        completedAt: new Date(),
        durationMs,
        outcomeKind: runDecision.outcomeKind,
        verificationReference: runDecision.verificationReference,
        errorClass: runDecision.errorClass,
        stepCount: runDecision.run.steps,
        attempt: runDecision.run.attempt,
        isRetry: runDecision.run.isRetry,
      });
      await createCoreUsageRecords(
        tx,
        usage.map((row) => ({
          executionId: finished.id,
          organizationId: row.organizationId,
          kind: row.kind,
          quantity: row.quantity,
          unit: row.unit,
          costAmount: row.costAmount,
          currency: row.currency,
          pricingVersion: row.pricingVersion,
          measurementClass: row.measurementClass,
        })),
      );
      return markCoreRequestStatus(
        tx,
        command.organizationId,
        created.record.id,
        runDecision.coreStatus,
        {
          onlyIfCurrentStatusIn: ['running', 'awaiting_approval'],
        },
      );
    });
    const cancelWon = marked.status === 'cancelled' && runDecision.coreStatus !== 'cancelled';
    await createCoreAuditEvent(db, {
      organizationId: command.organizationId,
      actorKind: 'system',
      ownerId: command.actorId,
      action:
        runDecision.outcomeKind === 'injection_suspected'
          ? 'injection_suspected'
          : 'execution_finished',
      outcome: runDecision.coreStatus,
      requestId: created.record.id,
      executionId: execution.id,
      correlationId,
      note: withContext(
        cancelWon
          ? 'Cancel requested; execution finished; external effects may have occurred.'
          : runDecision.executorInvoked
            ? runDecision.outcomeKind === 'injection_suspected'
              ? 'Injected instruction ignored. The run stopped. Page content was not stored.'
              : `Execution finished with ${runDecision.outcomeKind ?? runDecision.coreStatus}.`
            : `Coordinator refused before delegation: ${runDecision.failure ?? 'refused'}. No browser was launched.`,
        runDecision,
      ),
    });

    return present(db, command.organizationId, created.record.id, true, {
      verificationReference: runDecision.verificationReference,
      outcomeKind: runDecision.outcomeKind,
    });
  } catch (error) {
    await settleInterruptedRun(
      db,
      { createCoreAuditEvent, finishCoreExecution, markCoreRequestStatus },
      {
        organizationId: command.organizationId,
        actorId: command.actorId,
        requestId: created.record.id,
        executionId,
        correlationId,
      },
    );
    throw error;
  }
}

const FINISHED_FOR_CANCEL = new Set(['completed', 'failed', 'outcome_uncertain']);

/**
 * Cancel on a request that already finished is refused (G4 follow-up 1) rather
 * than recorded. A replay of an already recorded cancel key still returns that turn,
 * and a cancelled target stays an idempotent no-op.
 */
async function refuseCancelOfFinishedRequest(
  db: DbClient,
  runtime: Awaited<ReturnType<typeof coreRuntime>>,
  command: TurnCommand,
): Promise<void> {
  if (!command.parentRequestId) return;
  const replay = await db.coreRequest.findFirst({
    where: { organizationId: command.organizationId, idempotencyKey: command.idempotencyKey },
    select: { id: true },
  });
  if (replay) return;
  let target: { status: string; actorId: string } | null = null;
  try {
    target = await runtime.getCoreRequest(db, command.organizationId, command.parentRequestId);
  } catch (error) {
    if (!runtime.isPersistenceError(error) || error.code !== 'NOT_FOUND') throw error;
  }
  // Only the requesting user's own finished request is refused, so the 409 never
  // reveals the status of another user's request (review F5).
  if (target && target.actorId === command.actorId && FINISHED_FOR_CANCEL.has(target.status)) {
    throw new CoreRequestFinishedError(target.status);
  }
}

/**
 * One free-form ask. The request, its execution, the queued worker turn and the
 * audit row commit together, so a crash leaves either nothing or a complete turn.
 * A request left pending by a crash before that transaction is finished by the
 * replay of the same idempotency key.
 */
/** G1 relay callback (routine -> Rocket); see relay/service.ts. */
export async function receiveRelayCallback(
  db: DbClient,
  input: { raw: string; secretHeader: string | null },
): Promise<CallbackResult> {
  return handleRelayCallback(db, await coreRuntime(), input);
}

async function performAsk(
  db: DbClient,
  runtime: Awaited<ReturnType<typeof coreRuntime>>,
  chainPorts: ChainPorts,
  command: TurnCommand,
  correlationId: string | null,
): Promise<TurnPresentation> {
  const message = command.message?.trim() ?? '';
  if (message.length === 0) {
    throw new CoreCoordinationError('message is required');
  }
  const created = await runtime.createCoreRequest(db, {
    organizationId: command.organizationId,
    actorId: command.actorId,
    source: 'owner',
    derivedDescription: askDescription(message),
    workflowId: STEP6_CONVERSATION_CAPABILITY,
    workflowVersion: '1',
    idempotencyKey: command.idempotencyKey,
    parentId: command.parentRequestId ?? null,
    correlationId,
  });
  const record = created.record;
  if (created.created || record.status === 'pending') {
    const owner = { organizationId: command.organizationId, actorId: command.actorId };
    const v2 = conversationV2Enabled();
    // G1 unified core (default off): relevant folder excerpts and relevant earlier turns.
    const g1On = isG1UnifiedEnabled();
    const recent = await recentConversationTurns(
      db,
      chainPorts,
      owner,
      record.parentId ?? null,
      v2
        ? { turns: CONVERSATION_V2_CONTEXT_TURNS, walk: CONVERSATION_V2_ANCESTOR_WALK }
        : g1On
          ? { turns: G1_CONTEXT_CANDIDATES, walk: ASK_ANCESTOR_WALK }
          : undefined,
    );
    // G1 relay (CORE_G1_RELAY, default off): a configured Grok Bot answers through its routine
    // webhook; anything not fully configured, allowed and within limits stays with Core.
    // The relay branch is unchanged and runs before any Core prompt is assembled.
    const learningOn = isG1LearningEnabled();
    const learned = learningOn
      ? await applyLearningTurn(db, owner, record.id, message, record.parentId ?? null)
      : null;
    const learnedBlock = learned?.block ?? '';
    const learnedNotice = learningPromptSuffix(learned?.notice ?? null);
    const g1 = g1On
      ? assembleG1AskPrompt(message, recent, undefined, learnedBlock, learnedNotice)
      : null;
    if (isRelayEnabled()) {
      const plan = await planRelay(db, runtime, {
        organizationId: command.organizationId,
        message,
        decision: g1?.decision ?? routeTurn(message),
        // performAsk is reached only through requireCoreOwner routes.
        ownerAuthenticated: true,
      });
      if (plan.kind === 'relay') {
        if (command.attachmentIds && command.attachmentIds.length > 0) {
          const { associateAttachments } = await import('./attachments/service');
          await associateAttachments(
            db,
            { organizationId: command.organizationId, actorId: command.actorId },
            record.id,
            command.attachmentIds,
          );
        }
        try {
          await startRelayTurn(db, runtime, {
            organizationId: command.organizationId,
            actorId: command.actorId,
            requestId: record.id,
            correlationId,
            message,
            recent,
            plan,
            capabilities: (() => {
              const d = g1?.decision ?? routeTurn(message);
              return d.route === 'assistant' ? d.capabilities : [];
            })(),
          });
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
        }
        return present(db, command.organizationId, record.id, created.created, null);
      }
    }
    // The legacy prompt is always queued: it is the worker's fallback when v2 is off there.
    // With G1 unified on, that fallback is the G1 prompt, as on the relay branch.
    const assembledBase = g1 ?? assembleAskPrompt(message, recent);
    const promptCap = g1?.cap ?? STEP6_OBJECTIVE_CAP;
    let assembledPrompt = assembledBase.prompt;
    if (!g1) {
      const withKnowledge =
        learnedBlock && assembledPrompt.length + learnedBlock.length <= promptCap
          ? assembledPrompt + learnedBlock
          : assembledPrompt;
      assembledPrompt =
        learnedNotice && withKnowledge.length + learnedNotice.length <= promptCap
          ? withKnowledge + learnedNotice
          : withKnowledge;
      if (
        learnedNotice &&
        !assembledPrompt.includes(learnedNotice.trim()) &&
        assembledBase.prompt.length + learnedNotice.length <= promptCap
      ) {
        assembledPrompt = assembledBase.prompt + learnedNotice;
      }
    }
    const assembled = { ...assembledBase, prompt: assembledPrompt };
    const conversation = v2
      ? assembleConversationV2(
          message,
          recent,
          learned ? v2InstructionsFromKnowledge(learned.retrieved, learned.notice) : [],
        )
      : null;
    const queuedKnowledgeRefs = learned
      ? knowledgeRefsPresentInQueued(
          learned.retrieved,
          assembled.prompt,
          conversation?.json ?? null,
        )
      : [];
    const contextDigest = sha256Hex(
      conversation
        ? `${assembled.prompt}
${conversation.json}`
        : assembled.prompt,
    );
    // Every request whose text is copied into this row, for retention (F4) and holds.
    const copied = conversation
      ? [...new Set([...conversation.included, ...assembled.included])]
      : assembled.included;
    try {
      await db.$transaction(async (tx) => {
        const running = await runtime.markCoreRequestStatus(
          tx,
          command.organizationId,
          record.id,
          'running',
          { onlyIfCurrentStatus: 'pending' },
        );
        if (running.status !== 'running') return;
        const startedAt = new Date();
        const execution = await runtime.createCoreExecution(tx, {
          requestId: record.id,
          organizationId: command.organizationId,
          method: 'browser-ai',
          engine: 'execution-host',
          status: 'running',
          attempt: 1,
          isRetry: false,
          startedAt,
          modelProvider: ASK_MODEL.provider,
          modelId: ASK_MODEL.model,
          contextDigest,
          contextRefs: conversation
            ? {
                conversationRequestIds: copied,
                conversationVersion: 2,
                historyTurns: conversation.included.length,
                contextTokensEstimate: conversation.contextTokens,
                ...(g1
                  ? { instructionExcerpts: [...g1.sections], g1Route: g1.decision.route }
                  : {}),
                ...(queuedKnowledgeRefs.length > 0
                  ? {
                      knowledgeEntries: queuedKnowledgeRefs.map((r) => ({
                        id: r.id,
                        revision: r.revision,
                      })),
                    }
                  : {}),
              }
            : g1
              ? {
                  conversationRequestIds: assembled.included,
                  instructionExcerpts: [...g1.sections],
                  g1Route: g1.decision.route,
                  ...(queuedKnowledgeRefs.length > 0
                    ? {
                        knowledgeEntries: queuedKnowledgeRefs.map((r) => ({
                          id: r.id,
                          revision: r.revision,
                        })),
                      }
                    : {}),
                }
              : {
                  conversationRequestIds: assembled.included,
                  ...(queuedKnowledgeRefs.length > 0
                    ? {
                        knowledgeEntries: queuedKnowledgeRefs.map((r) => ({
                          id: r.id,
                          revision: r.revision,
                        })),
                      }
                    : {}),
                },
        });
        await insertStep6Prompt(tx, {
          organizationId: command.organizationId,
          requestId: record.id,
          prompt: assembled.prompt,
          now: startedAt,
          conversation: conversation?.json ?? null,
          ...(g1 ? { cap: g1.cap } : {}),
        });
        await runtime.createCoreAuditEvent(tx, {
          organizationId: command.organizationId,
          actorKind: 'system',
          ownerId: command.actorId,
          action: 'ask_enqueued',
          outcome: 'recorded',
          requestId: record.id,
          executionId: execution.id,
          correlationId,
          note:
            (conversation
              ? `Ask queued for one read-only worker answer (conversation v2). Context: ${conversation.included.length} earlier turn(s), about ${conversation.contextTokens} tokens; legacy fallback ${assembled.included.length} turn(s), ${assembled.prompt.length} characters; digest ${contextDigest}.`
              : `Ask queued for one read-only worker answer. Context: ${assembled.included.length} earlier turn(s), ${assembled.prompt.length} characters, digest ${contextDigest}.`) +
            (g1 ? ` ${g1AuditNote(g1)}` : ''),
        });
      });
    } catch (error) {
      // A concurrent replay already queued this turn. Present what is recorded.
      if (!isUniqueViolation(error)) throw error;
    }
  }
  return present(db, command.organizationId, record.id, created.created, null);
}

function isUniqueViolation(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'P2002' || /23505|unique constraint|duplicate key/i.test(text);
}

async function reportFor(db: DbClient, command: TurnCommand): Promise<CoreReport> {
  const { countCoreRequestsInWindow, listCoreExecutionsInWindow, listCoreUsageInWindow } =
    await coreRuntime();
  const from = new Date(command.from ?? '');
  const to = new Date(command.to ?? '');
  const [requests, executions, usage] = await Promise.all([
    countCoreRequestsInWindow(db, command.organizationId, from, to),
    listCoreExecutionsInWindow(db, command.organizationId, from, to),
    listCoreUsageInWindow(db, command.organizationId, from, to),
  ]);
  return buildCoreReport({
    from: command.from ?? '',
    to: command.to ?? '',
    requests,
    executions: executions.map((row) => ({
      status: row.status as CoreStatus,
      outcomeKind: row.outcomeKind,
      errorClass: row.errorClass,
      durationMs: row.durationMs,
    })),
    usage: usage.map((row) => ({
      kind: row.kind,
      quantity: row.quantity,
      costAmount: row.costAmount,
      measurementClass: row.measurementClass as CoreReport['measurementClasses'][number],
      commitmentState: row.commitmentState,
      callSequence: row.callSequence,
      executionId: row.executionId,
    })),
  });
}

export async function readConversationPage(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  input: { requestId: string; cursor?: string | null; limit?: number },
): Promise<ConversationPage | null> {
  if (!isCoreEnabled()) {
    throw new CoreDisabledError();
  }
  const runtime = await coreRuntime();
  return readConversation(db, runtime as unknown as ChainPorts, owner, input);
}

/**
 * State of one of the caller's own requests. A request of another user in the
 * same organization gets the same 404 as a missing one (review F5).
 */
export async function readCoreState(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  requestId: string,
): Promise<TurnPresentation> {
  if (!isCoreEnabled()) {
    throw new CoreDisabledError();
  }
  const { organizationId } = owner;
  const { getCoreRequest } = await coreRuntime();
  const request = await getCoreRequest(db, organizationId, requestId);
  if (request.actorId !== owner.actorId) throw new CoreRequestNotFoundError();
  let result: TurnPresentation['result'] = null;
  if (request.workflowId === 'report') {
    const match = /from (.+); to (.+)$/.exec(request.derivedDescription);
    if (match) {
      result = await reportFor(db, {
        organizationId,
        actorId: request.actorId,
        idempotencyKey: request.idempotencyKey,
        kind: 'report',
        from: match[1],
        to: match[2],
      });
    }
  }
  return present(db, organizationId, requestId, false, result);
}

/** Same message and code as the persistence NOT_FOUND for a missing request. */
export class CoreRequestNotFoundError extends Error {
  constructor() {
    super('Core request was not found in this organization.');
    this.name = 'CoreRequestNotFoundError';
  }
}

export class CoreDisabledError extends Error {
  constructor() {
    super('Core is off.');
    this.name = 'CoreDisabledError';
  }
}

export async function confirmTurn(
  actor: { organizationId: string; actorId: string },
  body: { approvalId: string; actionHash: string },
  options?: TurnPorts,
): Promise<TurnPresentation | { conflict: true }> {
  const db = options?.db ?? (await getDb());
  const result = await confirmAndContinue({
    db,
    organizationId: actor.organizationId,
    actorId: actor.actorId,
    approvalId: body.approvalId,
    actionHash: body.actionHash,
    ports: {
      db,
      planner: options?.planner,
      sessionFor: options?.sessionFor,
      prices: options?.prices,
      modelProvider: options?.modelProvider,
      modelId: options?.modelId,
      registry: options?.registry,
      now: options?.now,
    },
    now: options?.now,
  });
  if (result.outcome === 'conflict') return { conflict: true };
  return present(db, actor.organizationId, result.requestId, false, {
    verificationReference: null,
    outcomeKind: result.outcomeKind,
  });
}

export async function rejectTurn(
  actor: { organizationId: string; actorId: string },
  body: { approvalId: string; actionHash: string },
  options?: TurnPorts,
): Promise<TurnPresentation | { conflict: true }> {
  const db = options?.db ?? (await getDb());
  const result = await rejectAndStop({
    db,
    organizationId: actor.organizationId,
    actorId: actor.actorId,
    approvalId: body.approvalId,
    actionHash: body.actionHash,
    now: options?.now,
  });
  if (result.outcome === 'conflict') return { conflict: true };
  return present(db, actor.organizationId, result.requestId, false, {
    verificationReference: null,
    outcomeKind: 'approval_rejected',
  });
}

/** Cancel targeted a request that already finished. */
export class CoreRequestFinishedError extends Error {
  readonly targetStatus: string;

  constructor(targetStatus: string) {
    super(`The request already finished (${targetStatus}).`);
    this.name = 'CoreRequestFinishedError';
    this.targetStatus = targetStatus;
  }
}

/** The follow-up's parent is not a request of this owner. */
export class CoreParentNotFoundError extends Error {
  constructor() {
    super('Parent request was not found.');
    this.name = 'CoreParentNotFoundError';
  }
}

export class CoreCoordinationError extends Error {
  readonly failure: string;

  constructor(failure: string) {
    super(failure);
    this.name = 'CoreCoordinationError';
    this.failure = failure;
  }
}
