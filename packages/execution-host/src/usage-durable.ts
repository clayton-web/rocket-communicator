import {
  nanoToUsd,
  SPEND_LIMITS_OFF,
  type SpendLedgerRow,
  type SpendLimitConfig,
} from '@aicaa/rocket-core';
import {
  createCoreExecution,
  createCoreRequest,
  recordReconciledSpend,
  releaseCoreSpend,
  reserveCoreSpend,
  settleCoreSpend,
  type CoreSpendUsage,
  type DbClient,
  type ReservationOverrun,
} from '@aicaa/db';

import { STEP6_READONLY_CAPABILITY } from './live-planner.js';

interface ExecutionIds {
  requestId: string;
  executionId: string;
}

/** core_usage_record.pricing_version is varchar(64). The price table's note is longer. */
function boundedVersion(value: string): string {
  const version = value.length > 0 ? value : 'execution-host';
  return version.slice(0, 64);
}

/**
 * Writes one cost row per provider call. A later reconcile of an uncertain
 * commitment records token measurements and does not open a new commitment.
 */
export function createDurableUsage(
  db: DbClient,
  organizationId: string,
  options?: {
    limitsFor?: (row: SpendLedgerRow) => SpendLimitConfig;
    /**
     * Review F8: a settled or reconciled actual above its reservation. The session
     * sets the organization stop and records an anomaly, so no further call runs
     * until the owner clears it. Exposure is therefore at most one call's overrun.
     */
    onOverrun?: (input: {
      requestId: string;
      executionId: string;
      callSequence: number;
      overrun: ReservationOverrun;
    }) => Promise<void>;
  },
) {
  const ids = new Map<string, ExecutionIds>();
  const reserved = new Set<string>();
  const uncertain = new Set<string>();
  const settled = new Set<string>();

  async function ensure(row: SpendLedgerRow): Promise<ExecutionIds> {
    const existing = ids.get(row.taskId);
    if (existing) return existing;
    const found = await db.coreRequest.findFirst({
      where: { id: row.taskId, organizationId },
    });
    if (found) {
      const execution = await db.coreExecution.findFirst({
        where: { requestId: found.id, organizationId },
        orderBy: { startedAt: 'desc' },
      });
      if (execution) {
        const bound = { requestId: found.id, executionId: execution.id };
        ids.set(row.taskId, bound);
        return bound;
      }
    }
    const request = await createCoreRequest(db, {
      organizationId,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: `execution-host ${row.capability}`,
      workflowId: row.capability,
      workflowVersion: '1',
      idempotencyKey: `host-${row.taskId}`,
    });
    const execution = await createCoreExecution(db, {
      requestId: request.record.id,
      organizationId,
      method: 'browser-ai',
      engine: 'execution-host',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(row.recordedAtMs),
      modelProvider: row.provider,
      modelId: row.model,
    });
    const created = { requestId: request.record.id, executionId: execution.id };
    ids.set(row.taskId, created);
    return created;
  }

  function key(row: SpendLedgerRow): string {
    return `${row.taskId}:${row.callSequence}`;
  }

  return {
    executionId(taskId: string): string | null {
      return ids.get(taskId)?.executionId ?? null;
    },
    async priorStep6Reservation(taskId: string): Promise<string | null> {
      const found = await db.coreRequest.findFirst({
        where: { id: taskId, organizationId },
      });
      if (!found) return null;
      const execution = await db.coreExecution.findFirst({
        where: { requestId: found.id, organizationId },
        orderBy: { startedAt: 'desc' },
      });
      if (!execution) return null;
      const commitment = await db.coreUsageRecord.findFirst({
        where: { executionId: execution.id, kind: 'ai_cost_commitment', callSequence: 1 },
      });
      return commitment?.commitmentState ?? null;
    },
    async markStep6Uncertain(taskId: string): Promise<void> {
      const found = await db.coreRequest.findFirst({
        where: { id: taskId, organizationId },
      });
      if (!found) return;
      const execution = await db.coreExecution.findFirst({
        where: { requestId: found.id, organizationId },
        orderBy: { startedAt: 'desc' },
      });
      if (!execution) return;
      const commitment = await db.coreUsageRecord.findFirst({
        where: {
          executionId: execution.id,
          kind: 'ai_cost_commitment',
          callSequence: 1,
          commitmentState: 'outstanding',
        },
      });
      if (!commitment) return;
      await settleCoreSpend(db, {
        organizationId,
        executionId: execution.id,
        callSequence: 1,
        usage: null,
      });
    },
    async sync(row: SpendLedgerRow): Promise<void> {
      if (!Number.isFinite(row.costNano) || row.costNano < 0) throw new Error('usage_cost');
      const bound = await ensure(row);
      const id = key(row);
      if (!reserved.has(id)) {
        const reservedRow = await reserveCoreSpend(db, {
          organizationId,
          requestId: bound.requestId,
          executionId: bound.executionId,
          callSequence: row.callSequence,
          callClass: 'planning',
          reservationUsd: nanoToUsd(row.costNano),
          pricingVersion: boundedVersion(row.pricingVersion),
          now: new Date(row.recordedAtMs),
          limits: options?.limitsFor?.(row) ?? SPEND_LIMITS_OFF,
        });
        if (reservedRow.outcome === 'refused')
          throw new Error(`usage_refused:${reservedRow.reason}`);
        if (reservedRow.outcome === 'existing' && row.capability === STEP6_READONLY_CAPABILITY) {
          if (reservedRow.state === 'outstanding') {
            await settleCoreSpend(db, {
              organizationId,
              executionId: bound.executionId,
              callSequence: row.callSequence,
              usage: null,
            });
          }
          if (row.state === 'outstanding') throw new Error('usage_already_reserved');
          reserved.add(id);
          if (row.state === 'uncertain') uncertain.add(id);
          return;
        }
        reserved.add(id);
      }
      if (row.state === 'released') {
        await releaseCoreSpend(db, {
          organizationId,
          executionId: bound.executionId,
          callSequence: row.callSequence,
        });
        return;
      }
      if (row.state === 'uncertain' && !uncertain.has(id)) {
        await settleCoreSpend(db, {
          organizationId,
          executionId: bound.executionId,
          callSequence: row.callSequence,
          usage: null,
        });
        uncertain.add(id);
        return;
      }
      if (row.state === 'settled' && !settled.has(id)) {
        const usage = usageFor(row);
        const result = uncertain.has(id)
          ? await recordReconciledSpend(db, {
              organizationId,
              executionId: bound.executionId,
              callSequence: row.callSequence,
              usage,
            })
          : await settleCoreSpend(db, {
              organizationId,
              executionId: bound.executionId,
              callSequence: row.callSequence,
              usage,
            });
        settled.add(id);
        if ('overrun' in result && result.overrun && options?.onOverrun) {
          await options.onOverrun({
            requestId: bound.requestId,
            executionId: bound.executionId,
            callSequence: row.callSequence,
            overrun: result.overrun,
          });
        }
      }
    },
  };
}

function usageFor(row: SpendLedgerRow): CoreSpendUsage {
  return {
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    ...(typeof row.cachedInputTokens === 'number'
      ? { cachedInputTokens: row.cachedInputTokens }
      : {}),
    calculatedUsd: nanoToUsd(row.costNano),
    pricingVersion: boundedVersion(row.pricingVersion),
    source: row.measurement === 'actual' ? 'provider' : 'estimated',
    providerReportedUsd: row.providerReportedUsd,
  };
}
