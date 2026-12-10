import {
  createEvidenceConsequentialPort,
  createExecutionCoordinator,
  type ExecutionCoordinator,
  type ExecutionCoordinatorOptions,
  type PreserveCall,
  type RuntimeTaskStatus,
} from '@aicaa/rocket-core';

import type { DbClient } from '../client/create-prisma-client.js';
import { loadOperationEvidence } from './consequential-ledger.js';
import { preserveConsequentialOutcome } from './s2-history.js';

/**
 * Coordinator whose consequential port is the durable operation ledger.
 * stopEverything and cancel write preserveConsequentialOutcome for each planned
 * action. The Step 5 host worker that would call this on each tick does not
 * exist yet; this factory is the wiring point.
 */
export type DurableExecutionCoordinator = Omit<
  ExecutionCoordinator,
  'stopEverything' | 'cancel'
> & {
  readonly port: ReturnType<typeof createEvidenceConsequentialPort>;
  stopEverything(atMs: number): Promise<{ readonly cancelled: readonly string[] }>;
  cancel(
    taskId: string,
  ): Promise<{ ok: true; status: RuntimeTaskStatus } | { ok: false; reason: string }>;
};

export async function createDurableExecutionCoordinator(
  db: DbClient,
  organizationId: string,
  options: Omit<ExecutionCoordinatorOptions, 'consequential'> = {},
  nowMs = Date.now(),
): Promise<DurableExecutionCoordinator> {
  const evidence = await loadOperationEvidence(db, organizationId);
  const port = createEvidenceConsequentialPort(evidence, nowMs);
  const coordinator = createExecutionCoordinator({ ...options, consequential: port });

  async function commit(calls: readonly PreserveCall[]): Promise<void> {
    for (const call of calls) {
      for (const action of call.actions) {
        await preserveConsequentialOutcome(db, {
          organizationId,
          actionId: action.actionId,
          control: call.control,
        });
      }
    }
  }

  return {
    ...coordinator,
    port,
    async stopEverything(atMs: number) {
      const start = port.pending().length;
      for (const key of new Set(port.evidence().map((row) => row.operationKey))) {
        port.preserve(key, 'emergency_stop');
      }
      const result = coordinator.stopEverything(atMs);
      await commit(port.pending().slice(start));
      return result;
    },
    async cancel(taskId: string) {
      const start = port.pending().length;
      const result = coordinator.cancel(taskId);
      await commit(port.pending().slice(start));
      return result;
    },
  };
}
