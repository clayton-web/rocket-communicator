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

import {
  confirmAndContinue,
  dropHeldApprovalSession,
  rejectAndStop,
  FIXTURE_SESSION,
  runObjectiveTurn,
  withFixtureSession,
} from './ai-turn';
import { sha256Hex } from './digest';
import { executeSyntheticPage } from './playwright-adapter';
import { isCoreEnabled } from './flag';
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

export type TurnKind = 'run' | 'report' | 'cancel';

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
  spend?: { committed: number; calculated: number; measurementClass: string } | null;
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
}

function capabilityIdFor(kind: TurnKind): string {
  if (kind === 'run') return SYNTHETIC_PAGE_READ.id;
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
  const request = await getCoreRequest(db, organizationId, requestId);
  const execution = await getCoreExecutionForRequest(db, organizationId, requestId);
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
  };
  if (request.workflowId !== 'synthetic-ai-browse' && !visibility.waitingForApproval) {
    return base;
  }
  const pending = visibility.waitingForApproval
    ? await (await loadCoreIndex()).findPendingApproval(db, organizationId, requestId)
    : null;
  const spend = execution
    ? await (await loadCoreIndex()).summarizeCoreSpend(db, organizationId, execution.id)
    : null;
  return {
    ...base,
    ...(pending
      ? {
          pendingApproval: {
            approvalId: pending.id,
            summary: pending.summary,
            expiresAt: pending.expiresAt.toISOString(),
            actionHash: pending.actionHash,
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
  planner?: (prompt: string, signal?: AbortSignal) => Promise<unknown> | unknown;
  sessionFor?: (
    targetUrl: string,
  ) =>
    | import('./ai-browser-adapter').BrowserSession
    | Promise<import('./ai-browser-adapter').BrowserSession>;
  productBrowser?: import('playwright-core').Browser;
  prices?: Readonly<Record<string, import('./rules').ModelPrice>>;
  modelProvider?: string;
  modelId?: string;
  approvalTtlMs?: number;
  now?: () => Date;
  liveEndpoint?: string | null;
  sourceCommit?: string | null;
  fixtureId?: string | null;
  fixtureContentHash?: string | null;
  ceilings?: import('./rules').SpendCeilings;
  evaluationAllowlist?: readonly string[];
  [FIXTURE_SESSION]?: true;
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

/** In-memory and custom test sessions. Not used by the HTTP product path. */
export async function performFixtureTurn(
  command: TurnCommand,
  options?: TurnPorts,
): Promise<TurnPresentation> {
  if (!options?.sessionFor) return performTurn(command, options);
  return performTurn(command, withFixtureSession(options));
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
  const fixture =
    options !== undefined &&
    FIXTURE_SESSION in options &&
    (options as TurnPorts & { [FIXTURE_SESSION]?: true })[FIXTURE_SESSION] === true;
  if (
    command.capabilityId === 'synthetic-ai-browse' ||
    (command.objective !== undefined && command.capabilityId === undefined) ||
    (command.capabilityId !== undefined && command.capabilityId !== capabilityIdFor(command.kind))
  ) {
    return runObjectiveTurn(
      command,
      {
        db,
        planner: options?.planner,
        productBrowser: options?.productBrowser,
        ...(fixture && options?.sessionFor
          ? { sessionFor: options.sessionFor, [FIXTURE_SESSION]: true as const }
          : {}),
        prices: options?.prices,
        modelProvider: options?.modelProvider,
        modelId: options?.modelId,
        approvalTtlMs: options?.approvalTtlMs,
        now: options?.now,
        registry: options?.registry,
        liveEndpoint: options?.liveEndpoint,
        sourceCommit: options?.sourceCommit,
        fixtureId: options?.fixtureId,
        fixtureContentHash: options?.fixtureContentHash,
        ceilings: options?.ceilings,
        evaluationAllowlist: options?.evaluationAllowlist,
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
          const closed = await (
            await loadCoreIndex()
          ).closeCancelledRun(db, {
            organizationId: command.organizationId,
            requestId: command.parentRequestId,
            now: new Date(),
          });
          if (closed.closed) {
            const execution = await (
              await loadCoreIndex()
            ).getCoreExecutionForRequest(db, command.organizationId, command.parentRequestId);
            if (execution) await dropHeldApprovalSession(execution.id);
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
    })),
  });
}

export async function readCoreState(
  db: DbClient,
  organizationId: string,
  requestId: string,
): Promise<TurnPresentation> {
  if (!isCoreEnabled()) {
    throw new CoreDisabledError();
  }
  const { getCoreRequest } = await coreRuntime();
  const request = await getCoreRequest(db, organizationId, requestId);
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
      evaluationAllowlist: options?.evaluationAllowlist,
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

export class CoreCoordinationError extends Error {
  readonly failure: string;

  constructor(failure: string) {
    super(failure);
    this.name = 'CoreCoordinationError';
    this.failure = failure;
  }
}
