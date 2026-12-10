import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CORE_STATUSES } from '../src/core/core-repository.js';
import {
  consumeCoreApproval,
  createCoreApproval,
  rejectCoreApproval,
  reserveCoreSpend,
  settleCoreSpend,
  SPEND_LIMITS_OFF,
} from '../src/core/agent1-repository.js';
import { createCoreExecution, createCoreRequest } from '../src/core/core-repository.js';
import { createTestDatabase } from '../src/testing.js';

const migrationPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../prisma/migrations/20261206180000_core_agent1/migration.sql',
);
const coreSource = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../rocket-core/src/execution.ts'),
  'utf8',
);

function statusList(sql: string, constraint: string): string[] {
  const match = new RegExp(`${constraint}[\\s\\S]*?CHECK \\(([\\s\\S]*?)\\)`).exec(sql);
  if (!match?.[1]) throw new Error(`missing ${constraint}`);
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map((item) => item[1] ?? '');
}

describe('WP-AGENT-1 migration safety and status parity', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8');

  it('is additive on Core tables only', () => {
    expect(sql).not.toMatch(/DROP\s+TABLE/i);
    expect(sql).not.toMatch(/DROP\s+COLUMN/i);
    expect(sql).not.toMatch(/REFERENCES/i);
    expect(sql).not.toMatch(/gmail|reminder|task_suggestion|communication_/i);
    expect(sql).toContain('CREATE TABLE "core_approval"');
    expect(sql).toContain('awaiting_approval');
    expect(sql).toContain('browser-ai');
    expect(sql).toContain('uncertain');
  });

  it('keeps code statuses equal to the SQL checks', () => {
    const request = statusList(sql, 'core_request_status_check');
    const execution = statusList(sql, 'core_execution_status_check');
    expect(request).toEqual([...CORE_STATUSES]);
    expect(execution).toEqual([...CORE_STATUSES]);
    const rocket = /export const CORE_STATUSES = \[([\s\S]*?)\]/.exec(coreSource);
    const names = [...(rocket?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);
    expect(names).toEqual([...CORE_STATUSES]);
  });
});

describe('WP-AGENT-1 approval and spend on PGlite', () => {
  it('consumes an approval once and rejects a replay', async () => {
    const db = await createTestDatabase();
    try {
      const request = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective abc',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: 'approval-once',
      });
      const execution = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: 'org-a',
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'awaiting_approval',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      await db.prisma.coreRequest.update({
        where: { id: request.record.id },
        data: { status: 'awaiting_approval' },
      });
      const approval = await createCoreApproval(db.prisma, {
        organizationId: 'org-a',
        requestId: request.record.id,
        executionId: execution.id,
        stepIndex: 1,
        actorId: 'owner-a',
        actionHash: 'hash-1',
        permissionsHash: 'perm',
        actionType: 'click',
        targetOrigin: 'http://127.0.0.1:9',
        targetPath: '/form',
        selector: '#submit',
        elementIdentity: 'submit-1',
        accessibleName: 'Submit',
        formAction: '/done',
        formMethod: 'post',
        payloadHash: 'abc',
        summary: 'click /form #submit',
        expiresAt: new Date(Date.now() + 60_000),
      });
      const first = await consumeCoreApproval(db.prisma, {
        organizationId: 'org-a',
        approvalId: approval.id,
        actorId: 'owner-a',
        actionHash: 'hash-1',
        now: new Date(),
        leaseId: 'lease-1',
      });
      const second = await consumeCoreApproval(db.prisma, {
        organizationId: 'org-a',
        approvalId: approval.id,
        actorId: 'owner-a',
        actionHash: 'hash-1',
        now: new Date(),
        leaseId: 'lease-2',
      });
      expect(first.outcome).toBe('consumed');
      expect(second.outcome).toBe('conflict');
      const stored = await db.prisma.coreApproval.findFirst({ where: { id: approval.id } });
      expect(stored?.decision).toBe('approved');
      expect(stored?.consumedAt).not.toBeNull();
    } finally {
      await db.close();
    }
  });

  it('rejects without executing and keeps a missing-usage reservation uncertain', async () => {
    const db = await createTestDatabase();
    try {
      const request = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective def',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: 'reject-spend',
      });
      const execution = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: 'org-a',
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'awaiting_approval',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      await db.prisma.coreRequest.update({
        where: { id: request.record.id },
        data: { status: 'awaiting_approval' },
      });
      const approval = await createCoreApproval(db.prisma, {
        organizationId: 'org-a',
        requestId: request.record.id,
        executionId: execution.id,
        stepIndex: 1,
        actorId: 'owner-a',
        actionHash: 'hash-2',
        permissionsHash: 'perm',
        actionType: 'click',
        targetOrigin: 'http://127.0.0.1:9',
        targetPath: '/form',
        selector: '#submit',
        elementIdentity: 'submit-1',
        accessibleName: 'Submit',
        formAction: null,
        formMethod: null,
        payloadHash: 'def',
        summary: 'click /form #submit',
        expiresAt: new Date(Date.now() + 60_000),
      });
      const rejected = await rejectCoreApproval(db.prisma, {
        organizationId: 'org-a',
        approvalId: approval.id,
        actorId: 'owner-a',
        actionHash: 'hash-2',
        now: new Date(),
      });
      expect(rejected.outcome).toBe('rejected');
      const requestRow = await db.prisma.coreRequest.findFirst({
        where: { id: request.record.id },
      });
      expect(requestRow?.status).toBe('cancelled');

      const other = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: 'org-a',
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 2,
        isRetry: false,
        startedAt: new Date(),
      });
      const reserved = await reserveCoreSpend(db.prisma, {
        organizationId: 'org-a',
        requestId: request.record.id,
        executionId: other.id,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.2,
        pricingVersion: 's1-mock',
        limits: SPEND_LIMITS_OFF,
      });
      expect(reserved.outcome).toBe('reserved');
      const missing = await settleCoreSpend(db.prisma, {
        organizationId: 'org-a',
        executionId: other.id,
        callSequence: 1,
        usage: null,
      });
      expect(missing.row.commitmentState).toBe('uncertain');
      expect(missing.row.costAmount).toBe(0.2);
      const again = await settleCoreSpend(db.prisma, {
        organizationId: 'org-a',
        executionId: other.id,
        callSequence: 1,
        usage: {
          inputTokens: 10,
          outputTokens: 10,
          calculatedUsd: 0.2,
          pricingVersion: 's1-mock',
          source: 'estimated',
        },
      });
      expect(again.transitioned).toBe(false);
      expect(again.row.commitmentState).toBe('uncertain');
      const unknown = await reserveCoreSpend(db.prisma, {
        organizationId: 'org-a',
        requestId: request.record.id,
        executionId: other.id,
        callSequence: 2,
        callClass: 'planning',
        reservationUsd: null,
        pricingVersion: null,
      });
      expect(unknown).toEqual({ outcome: 'refused', reason: 'unknown_price' });
    } finally {
      await db.close();
    }
  });

  it('reserves past the old ceilings unless a limit is configured', async () => {
    const db = await createTestDatabase();
    try {
      const request = await createCoreRequest(db.prisma, {
        organizationId: 'org-limits',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective limits',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: 'limits',
      });
      const execution = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: 'org-limits',
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      const open = await reserveCoreSpend(db.prisma, {
        organizationId: 'org-limits',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 40,
        pricingVersion: 's1-mock',
        limits: SPEND_LIMITS_OFF,
      });
      expect(open.outcome).toBe('reserved');
      const missingLimits = await reserveCoreSpend(db.prisma, {
        organizationId: 'org-limits',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 4,
        callClass: 'planning',
        reservationUsd: 0.1,
        pricingVersion: 's1-mock',
      });
      expect(missingLimits).toEqual({ outcome: 'refused', reason: 'malformed' });
      const capped = await reserveCoreSpend(db.prisma, {
        organizationId: 'org-limits',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 2,
        callClass: 'retry',
        reservationUsd: 0.2,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 0.5, monthLimitUsd: 50 },
      });
      expect(capped).toMatchObject({ outcome: 'refused', reason: 'task' });
      const unset = await reserveCoreSpend(db.prisma, {
        organizationId: 'org-limits',
        requestId: request.record.id,
        executionId: execution.id,
        callSequence: 3,
        callClass: 'replan',
        reservationUsd: 0.2,
        pricingVersion: 's1-mock',
        limits: SPEND_LIMITS_OFF,
      });
      expect(unset.outcome).toBe('reserved');
    } finally {
      await db.close();
    }
  });
});
