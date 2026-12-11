import { authorizeGracefulResume } from '@aicaa/s2-action';
import {
  createEvidenceConsequentialPort,
  createExecutionCoordinator,
  LIVENESS_STALE_MS,
  type ExecutionCoordinator,
  type ExecutionCoordinatorOptions,
  type PreserveCall,
  type RuntimeTaskStatus,
} from '@aicaa/rocket-core';

import type { DbClient } from '../client/create-prisma-client.js';
import { loadOperationEvidence } from './consequential-ledger.js';
import { getExecutionLiveness } from './execution-liveness.js';
import { preserveConsequentialOutcome } from './s2-history.js';

/**
 * Coordinator whose consequential port is the durable operation ledger.
 * stopEverything, kill, and a host-loss step preserve every unresolved
 * operation in the organization. Cancel reloads evidence and preserves only
 * the keys that task holds. The Step 5 host worker that would call this on
 * each tick does not exist yet; this factory is the wiring point.
 */
export type DurableExecutionCoordinator = Omit<
  ExecutionCoordinator,
  'stopEverything' | 'cancel' | 'kill' | 'step' | 'run'
> & {
  readonly port: ReturnType<typeof createEvidenceConsequentialPort>;
  stopEverything(atMs: number): Promise<{ readonly cancelled: readonly string[] }>;
  cancel(
    taskId: string,
  ): Promise<{ ok: true; status: RuntimeTaskStatus } | { ok: false; reason: string }>;
  kill(): Promise<void>;
  step(nowMs: number): Promise<void>;
  run(startMs: number): Promise<number>;
  resume(input: {
    readonly payload: string;
    readonly signature: Buffer;
    readonly publicKeyPem: string;
    readonly now?: number;
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
};

export async function createDurableExecutionCoordinator(
  db: DbClient,
  organizationId: string,
  options: Omit<ExecutionCoordinatorOptions, 'consequential'> = {},
  nowMs = Date.now(),
): Promise<DurableExecutionCoordinator> {
  const evidence = await loadOperationEvidence(db, organizationId);
  const port = createEvidenceConsequentialPort(evidence, nowMs);
  const workerId = options.workerId ?? 'rocket-execution';
  const storedLiveness = await getExecutionLiveness(db, workerId);
  const restoredStop = storedLiveness?.gracefulStopAt?.getTime();
  const coordinator = createExecutionCoordinator({
    ...options,
    workerId,
    consequential: port,
    ...(restoredStop !== undefined ? { gracefulStopAtMs: restoredStop } : {}),
  });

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

  async function reload(): Promise<void> {
    port.reloadEvidence(await loadOperationEvidence(db, organizationId));
  }

  function planLoaded(control: 'cancel' | 'emergency_stop'): void {
    for (const key of new Set(port.evidence().map((row) => row.operationKey))) {
      port.preserve(key, control);
    }
  }

  /** Same gap the coordinator uses. A host-loss step preserves the whole org. */
  function hostAboutToBeLost(nowMs: number): boolean {
    const history = coordinator.liveness();
    const last = history.length === 0 ? null : history[history.length - 1];
    if (!last || last.gracefulStopAtMs !== null) return false;
    return nowMs - last.recordedAtMs > LIVENESS_STALE_MS;
  }

  return {
    ...coordinator,
    port,
    async stopEverything(atMs: number) {
      await reload();
      const start = port.pending().length;
      planLoaded('emergency_stop');
      const result = coordinator.stopEverything(atMs);
      await commit(port.pending().slice(start));
      return result;
    },
    async cancel(taskId: string) {
      const existing = coordinator.task(taskId);
      if (!existing) return { ok: false, reason: 'missing' };
      const active =
        existing.status === 'queued' ||
        existing.status === 'running' ||
        existing.status === 'awaiting_approval';
      if (!active) return { ok: true, status: existing.status };
      await reload();
      const start = port.pending().length;
      const result = coordinator.cancel(taskId);
      if (result.ok) await commit(port.pending().slice(start));
      return result;
    },
    async kill() {
      await reload();
      const start = port.pending().length;
      planLoaded('emergency_stop');
      coordinator.kill();
      await commit(port.pending().slice(start));
    },
    async step(nowMs: number) {
      await reload();
      const loseHost = hostAboutToBeLost(nowMs);
      const start = port.pending().length;
      coordinator.step(nowMs);
      if (loseHost) planLoaded('emergency_stop');
      await commit(port.pending().slice(start));
    },
    async resume(input) {
      const now = input.now ?? Date.now();
      const decision = authorizeGracefulResume({
        payload: input.payload,
        signature: input.signature,
        publicKeyPem: input.publicKeyPem,
        workerId,
        now,
      });
      if (!decision.ok) return decision;
      const row = await getExecutionLiveness(db, workerId);
      if (!row?.gracefulStopAt) return { ok: false, reason: 'not-stopped' };
      await db.executionHostLiveness.update({
        where: { workerId },
        data: { gracefulStopAt: null },
      });
      coordinator.clearGracefulStop();
      return { ok: true };
    },
    async run(startMs: number) {
      await reload();
      const loseHost = hostAboutToBeLost(startMs);
      const start = port.pending().length;
      const ended = coordinator.run(startMs);
      if (loseHost) planLoaded('emergency_stop');
      await commit(port.pending().slice(start));
      return ended;
    },
  };
}
