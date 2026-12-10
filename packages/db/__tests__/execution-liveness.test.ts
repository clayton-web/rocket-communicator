import { describe, expect, it } from 'vitest';
import {
  getExecutionLiveness,
  getExecutionTaskRun,
  upsertExecutionLiveness,
  upsertExecutionTaskRun,
} from '../src/core/execution-liveness.js';
import { createTestDatabase } from '../src/testing.js';

describe('execution host liveness', () => {
  it('keeps one liveness row and leaves an interrupted task interrupted', async () => {
    const db = await createTestDatabase();
    try {
      const firstAt = new Date('2026-12-10T18:00:00.000Z');
      const secondAt = new Date('2026-12-10T18:00:30.000Z');
      await upsertExecutionLiveness(db.prisma, {
        workerId: 'host-1',
        recordedAt: firstAt,
        gracefulStopAt: null,
        slotCount: 2,
        busySlots: 1,
        waitingTasks: 0,
      });
      await upsertExecutionLiveness(db.prisma, {
        workerId: 'host-1',
        recordedAt: secondAt,
        gracefulStopAt: secondAt,
        slotCount: 2,
        busySlots: 0,
        waitingTasks: 0,
      });
      const rows = await db.prisma.executionHostLiveness.findMany();
      expect(rows).toHaveLength(1);
      const row = await getExecutionLiveness(db.prisma, 'host-1');
      expect(row?.recordedAt.toISOString()).toBe(secondAt.toISOString());
      expect(row?.gracefulStopAt?.toISOString()).toBe(secondAt.toISOString());
      expect(row?.slotCount).toBe(2);

      await upsertExecutionTaskRun(db.prisma, {
        id: 'run-1',
        workerId: 'host-1',
        taskId: 'job',
        slotIndex: 0,
        status: 'interrupted',
        capabilityId: 'R2',
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        profileDir: '/rocket/exec/slot-0/task-job/profile',
        runDir: '/rocket/exec/slot-0/task-job/run',
        uidStart: 100_001,
        uidCount: 16,
        stopReason: 'host_lost',
        restartedFrom: null,
        updatedAt: secondAt,
      });
      await upsertExecutionTaskRun(db.prisma, {
        id: 'run-2',
        workerId: 'host-1',
        taskId: 'job~restart',
        slotIndex: 0,
        status: 'running',
        capabilityId: 'R2',
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        profileDir: '/rocket/exec/slot-0/task-job~restart/profile',
        runDir: '/rocket/exec/slot-0/task-job~restart/run',
        uidStart: 100_001,
        uidCount: 16,
        stopReason: null,
        restartedFrom: 'run-1',
        updatedAt: secondAt,
      });
      const overwritten = await upsertExecutionTaskRun(db.prisma, {
        id: 'run-1',
        workerId: 'host-1',
        taskId: 'job',
        slotIndex: 0,
        status: 'running',
        capabilityId: 'R2',
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        profileDir: '/rocket/exec/slot-0/task-job/profile',
        runDir: '/rocket/exec/slot-0/task-job/run',
        uidStart: 100_001,
        uidCount: 16,
        stopReason: null,
        restartedFrom: null,
        updatedAt: secondAt,
      });
      expect(overwritten.status).toBe('interrupted');
      const interrupted = await getExecutionTaskRun(db.prisma, 'run-1');
      expect(interrupted?.status).toBe('interrupted');
      expect(interrupted?.profileDir).not.toBe(
        (await getExecutionTaskRun(db.prisma, 'run-2'))?.profileDir,
      );
    } finally {
      await db.close();
    }
  });
});
