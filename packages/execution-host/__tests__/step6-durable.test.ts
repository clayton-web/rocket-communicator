import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createCoreExecution,
  createCoreRequest,
  markCoreRequestStatus,
  reserveCoreSpend,
} from '@aicaa/db';
import { createTestDatabase } from '@aicaa/db/testing';
import { blankSignals } from '@aicaa/rocket-core';
import { describe, expect, it } from 'vitest';

import { STEP6_READONLY_CAPABILITY } from '../src/live-planner.js';
import { readOrgStop } from '../src/org-stop.js';
import { createMemoryQueue } from '../src/queue.js';
import { runOnDatabase } from '../src/session.js';

describe('step 6 durable record', () => {
  it('writes the answer, reservation, and actual cost on the existing request', async () => {
    const db = await createTestDatabase();
    try {
      const created = await createCoreRequest(db.prisma, {
        organizationId: 'org_test',
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; objective abc',
        workflowId: STEP6_READONLY_CAPABILITY,
        workflowVersion: '1',
        idempotencyKey: 'step6-durable-1',
      });
      await markCoreRequestStatus(db.prisma, 'org_test', created.record.id, 'running');
      await createCoreExecution(db.prisma, {
        requestId: created.record.id,
        organizationId: 'org_test',
        method: 'browser-ai',
        engine: 'execution-host',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date('2026-12-13T00:00:00.000Z'),
        modelProvider: 'openai',
        modelId: 'gpt-6.2-sol',
      });
      const queue = createMemoryQueue();
      await queue.enqueue({
        id: `q6_${created.record.id}`,
        organizationId: 'org_test',
        taskId: created.record.id,
        capabilityId: STEP6_READONLY_CAPABILITY,
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        turns: [{ action: null, signals: { ...blankSignals(), domText: 'vacancy rate' } }],
        nowMs: Date.parse('2026-12-13T00:00:00.000Z'),
      });
      const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-durable-'));
      await runOnDatabase(db.prisma, {
        organizationId: 'org_test',
        queue,
        workerId: 'host-step6',
        slots: 1,
        root,
        now: () => Date.parse('2026-12-13T00:00:01.000Z'),
        once: true,
        guestFirewall: async () => 'present',
        livePlanner: {
          model: 'gpt-6.2-sol',
          answer: async () => ({
            kind: 'answer' as const,
            text: 'About 1.2 percent.',
            usage: {
              inputTokens: 30,
              cachedInputTokens: 0,
              outputTokens: 8,
              source: 'provider' as const,
            },
          }),
        },
      });
      const request = await db.prisma.coreRequest.findFirst({ where: { id: created.record.id } });
      expect(request?.status).toBe('completed');
      const execution = await db.prisma.coreExecution.findFirst({
        where: { requestId: created.record.id },
      });
      expect(execution?.status).toBe('completed');
      expect(execution?.outcomeKind).toBe('answer');
      expect(execution?.durationMs).toBe(1_000);
      const note = await db.prisma.coreAuditEvent.findFirst({
        where: { requestId: created.record.id, action: 'step6_answer' },
      });
      expect(note?.note).toBe('About 1.2 percent.');
      const usage = await db.prisma.coreUsageRecord.findMany({
        where: { executionId: execution?.id ?? '' },
      });
      const reservation = usage.find((row) => row.kind === 'reservation');
      const commitment = usage.find((row) => row.kind === 'ai_cost_commitment');
      expect(reservation?.measurementClass).toBe('estimated');
      expect(commitment?.commitmentState).toBe('settled');
      expect(commitment?.measurementClass).toBe('calculated');
      expect(reservation?.costAmount ?? 0).toBeGreaterThan(commitment?.costAmount ?? 0);
    } finally {
      await db.close();
    }
  });

  it('does not call the model again when a step6 reservation already exists', async () => {
    const db = await createTestDatabase();
    try {
      const created = await createCoreRequest(db.prisma, {
        organizationId: 'org_test',
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; objective again',
        workflowId: STEP6_READONLY_CAPABILITY,
        workflowVersion: '1',
        idempotencyKey: 'step6-reclaim-1',
      });
      await markCoreRequestStatus(db.prisma, 'org_test', created.record.id, 'running');
      const execution = await createCoreExecution(db.prisma, {
        requestId: created.record.id,
        organizationId: 'org_test',
        method: 'browser-ai',
        engine: 'execution-host',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date('2026-12-13T00:00:00.000Z'),
        modelProvider: 'openai',
        modelId: 'gpt-6.2-sol',
      });
      await reserveCoreSpend(db.prisma, {
        organizationId: 'org_test',
        requestId: created.record.id,
        executionId: execution.id,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.02,
        pricingVersion: 'test',
        limits: { taskLimitUsd: null, monthLimitUsd: null },
      });
      const queue = createMemoryQueue();
      await queue.enqueue({
        id: `q6_${created.record.id}`,
        organizationId: 'org_test',
        taskId: created.record.id,
        capabilityId: STEP6_READONLY_CAPABILITY,
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        turns: [{ action: null, signals: { ...blankSignals(), domText: 'ask again' } }],
        nowMs: Date.parse('2026-12-13T00:00:00.000Z'),
      });
      let calls = 0;
      const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-reclaim-'));
      await runOnDatabase(db.prisma, {
        organizationId: 'org_test',
        queue,
        workerId: 'host-step6',
        slots: 1,
        root,
        now: () => Date.parse('2026-12-13T00:00:01.000Z'),
        once: true,
        guestFirewall: async () => 'present',
        livePlanner: {
          model: 'gpt-6.2-sol',
          answer: async () => {
            calls += 1;
            return { kind: 'answer' as const, text: 'should not run' };
          },
        },
      });
      expect(calls).toBe(0);
      const request = await db.prisma.coreRequest.findFirst({ where: { id: created.record.id } });
      expect(request?.status).toBe('failed');
      const commitment = await db.prisma.coreUsageRecord.findFirst({
        where: { executionId: execution.id, kind: 'ai_cost_commitment', callSequence: 1 },
      });
      expect(commitment?.commitmentState).toBe('uncertain');
      expect(commitment?.costAmount).toBeCloseTo(0.02);
      expect(await queue.getByTaskId('org_test', created.record.id)).toMatchObject({
        status: 'refused',
      });
    } finally {
      await db.close();
    }
  });

  it('does not stop the organization when settled spend exceeds the reservation but stays under the caps', async () => {
    const db = await createTestDatabase();
    try {
      const created = await createCoreRequest(db.prisma, {
        organizationId: 'org_test',
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'step6.readonly v1; objective overrun',
        workflowId: STEP6_READONLY_CAPABILITY,
        workflowVersion: '1',
        idempotencyKey: 'step6-overrun-within-cap',
      });
      await markCoreRequestStatus(db.prisma, 'org_test', created.record.id, 'running');
      await createCoreExecution(db.prisma, {
        requestId: created.record.id,
        organizationId: 'org_test',
        method: 'browser-ai',
        engine: 'execution-host',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date('2026-12-13T00:00:00.000Z'),
        modelProvider: 'openai',
        modelId: 'gpt-6.2-sol',
      });
      const queue = createMemoryQueue();
      await queue.enqueue({
        id: `q6_${created.record.id}`,
        organizationId: 'org_test',
        taskId: created.record.id,
        capabilityId: STEP6_READONLY_CAPABILITY,
        provider: 'openai',
        modelId: 'gpt-6.2-sol',
        turns: [{ action: null, signals: { ...blankSignals(), domText: 'vacancy rate' } }],
        nowMs: Date.parse('2026-12-13T00:00:00.000Z'),
      });
      const root = mkdtempSync(path.join(tmpdir(), 'rocket-step6-overrun-'));
      await runOnDatabase(db.prisma, {
        organizationId: 'org_test',
        queue,
        workerId: 'host-step6',
        slots: 1,
        root,
        now: () => Date.parse('2026-12-13T00:00:01.000Z'),
        once: true,
        guestFirewall: async () => 'present',
        livePlanner: {
          model: 'gpt-6.2-sol',
          answer: async () => ({
            kind: 'answer' as const,
            text: 'Within the cap.',
            usage: {
              inputTokens: 1_000,
              cachedInputTokens: 0,
              outputTokens: 80_000,
              source: 'provider' as const,
            },
          }),
        },
      });
      const commitment = await db.prisma.coreUsageRecord.findFirst({
        where: { kind: 'ai_cost_commitment', commitmentState: 'settled' },
      });
      expect(commitment?.costAmount ?? 0).toBeGreaterThan(0.36);
      expect(commitment?.costAmount ?? 0).toBeLessThan(2.4);
      expect(await readOrgStop(db.prisma, 'org_test')).toBeNull();
    } finally {
      await db.close();
    }
  });
});
