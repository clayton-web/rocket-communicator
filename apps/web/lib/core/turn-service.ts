import { createHash } from 'node:crypto';

import { pathToFileURL } from 'node:url';

import type { CoreHistoryCursor, CoreStatus, DbClient } from '@aicaa/db';

import { resolveTracedRuntimePath } from '@/lib/db/db-runtime-entry';
import { getDb } from '@/lib/db/server';
import { loadDbRuntime } from '@/lib/db/runtime-db';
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

import { isCoreEnabled } from './flag';
import type { ExecutionRecord } from './playwright-adapter';
import { buildCoreReport, MS_A_BUDGET, type CoreReport } from './rules';
import { SYNTHETIC_PAGE_READ } from './workflows';

export type TurnKind = 'run' | 'report' | 'cancel';

export interface TurnCommand {
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  kind: TurnKind;
  targetUrl?: string;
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
  history: {
    items: Array<{ id: string; status: string; workflowId: string; createdAt: string }>;
    nextCursor: CoreHistoryCursor | null;
  };
}

function fingerprint(command: TurnCommand): { workflowId: string; derivedDescription: string } {
  if (command.kind === 'run') {
    const digest = createHash('sha256')
      .update(command.targetUrl ?? '', 'utf8')
      .digest('hex');
    return {
      workflowId: SYNTHETIC_PAGE_READ.id,
      derivedDescription: `synthetic-page-read v1; target ${digest}`,
    };
  }
  if (command.kind === 'report') {
    return {
      workflowId: 'report',
      derivedDescription: `report v1; from ${command.from}; to ${command.to}`,
    };
  }
  return {
    workflowId: 'cancel',
    derivedDescription: `cancel v1; parent ${command.parentRequestId ?? 'none'}`,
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
  return {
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
    history: await historyFor(db, organizationId),
  };
}

function usageRows(executionId: string, organizationId: string, durationMs: number, steps: number) {
  return [
    {
      executionId,
      organizationId,
      kind: 'browser_seconds',
      quantity: durationMs / 1000,
      unit: 's',
      costAmount: null,
      currency: null,
      pricingVersion: null,
      measurementClass: 'estimated' as const,
    },
    {
      executionId,
      organizationId,
      kind: 'steps',
      quantity: steps,
      unit: 'count',
      costAmount: null,
      currency: null,
      pricingVersion: null,
      measurementClass: 'estimated' as const,
    },
    {
      executionId,
      organizationId,
      kind: 'tokens',
      quantity: null,
      unit: 'token',
      costAmount: null,
      currency: null,
      pricingVersion: null,
      measurementClass: 'unavailable' as const,
    },
    {
      executionId,
      organizationId,
      kind: 'cost',
      quantity: null,
      unit: 'usd',
      costAmount: null,
      currency: null,
      pricingVersion: null,
      measurementClass: 'unavailable' as const,
    },
  ];
}

export async function performTurn(
  command: TurnCommand,
  options?: { db?: DbClient; run?: typeof SYNTHETIC_PAGE_READ.execute },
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
  const identity = fingerprint(command);
  const created = await createCoreRequest(db, {
    organizationId: command.organizationId,
    actorId: command.actorId,
    source: 'owner',
    derivedDescription: identity.derivedDescription,
    workflowId: identity.workflowId,
    workflowVersion: '1',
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

  if (command.kind === 'report') {
    const report = await reportFor(db, command);
    await markCoreRequestStatus(db, command.organizationId, created.record.id, 'completed');
    await createCoreAuditEvent(db, {
      organizationId: command.organizationId,
      actorKind: 'system',
      ownerId: command.actorId,
      action: 'report_completed',
      outcome: 'recorded',
      requestId: created.record.id,
      executionId: null,
      correlationId,
      note: 'Deterministic Core report. Tokens and cost are unavailable.',
    });
    return present(db, command.organizationId, created.record.id, true, report);
  }

  if (command.kind === 'cancel') {
    if (command.parentRequestId) {
      try {
        const parent = await getCoreRequest(db, command.organizationId, command.parentRequestId);
        if (parent.status === 'pending' || parent.status === 'running') {
          await markCoreRequestStatus(db, command.organizationId, parent.id, 'cancelled');
        }
      } catch (error) {
        if (!runtime.isPersistenceError(error) || error.code !== 'NOT_FOUND') {
          throw error;
        }
      }
    }
    await markCoreRequestStatus(db, command.organizationId, created.record.id, 'completed');
    await createCoreAuditEvent(db, {
      organizationId: command.organizationId,
      actorKind: 'owner',
      ownerId: command.actorId,
      action: 'cancel_recorded',
      outcome: 'recorded',
      requestId: created.record.id,
      executionId: null,
      correlationId,
      note: 'Cancel turn recorded. No browser was launched.',
    });
    return present(db, command.organizationId, created.record.id, true, null);
  }

  await markCoreRequestStatus(db, command.organizationId, created.record.id, 'running');
  const startedAt = new Date();
  const execution = await createCoreExecution(db, {
    requestId: created.record.id,
    organizationId: command.organizationId,
    method: 'browser-deterministic',
    engine: 'playwright-core',
    status: 'running',
    attempt: 1,
    isRetry: false,
    startedAt,
  });

  let outcome: ExecutionRecord;
  try {
    const run = options?.run ?? SYNTHETIC_PAGE_READ.execute.bind(SYNTHETIC_PAGE_READ);
    outcome = await run({ targetUrl: command.targetUrl ?? '' }, MS_A_BUDGET);
  } catch (error) {
    const errorClass = error instanceof Error ? error.name : 'execution_error';
    outcome = {
      status: 'failed',
      outcomeKind: errorClass === 'LoopbackUrlError' ? 'external_target' : 'execution_error',
      verificationReference: null,
      errorClass: error instanceof Error && 'code' in error ? String(error.code) : errorClass,
      steps: 0,
      attempt: 1,
      isRetry: false,
      durationMs: Date.now() - startedAt.getTime(),
      stopReason: errorClass,
    };
  }

  const finished = await finishCoreExecution(db, {
    organizationId: command.organizationId,
    executionId: execution.id,
    status: outcome.status,
    completedAt: new Date(),
    durationMs: outcome.durationMs,
    outcomeKind: outcome.outcomeKind,
    verificationReference: outcome.verificationReference,
    errorClass: outcome.errorClass,
    stepCount: outcome.steps,
    attempt: outcome.attempt,
    isRetry: outcome.isRetry,
  });
  await createCoreUsageRecords(
    db,
    usageRows(finished.id, command.organizationId, outcome.durationMs, outcome.steps),
  );
  await markCoreRequestStatus(db, command.organizationId, created.record.id, outcome.status);
  await createCoreAuditEvent(db, {
    organizationId: command.organizationId,
    actorKind: 'system',
    ownerId: command.actorId,
    action:
      outcome.outcomeKind === 'injection_suspected' ? 'injection_suspected' : 'execution_finished',
    outcome: outcome.status,
    requestId: created.record.id,
    executionId: finished.id,
    correlationId,
    note:
      outcome.outcomeKind === 'injection_suspected'
        ? 'Injected instruction ignored. The run stopped. Page content was not stored.'
        : `Execution finished with ${outcome.outcomeKind ?? outcome.status}.`,
  });

  return present(db, command.organizationId, created.record.id, true, {
    verificationReference: outcome.verificationReference,
    outcomeKind: outcome.outcomeKind,
  });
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
