// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import {
  confirmTurn,
  CoreRequestFinishedError,
  rejectTurn,
  performTurn,
  type TurnPresentation,
} from '@/lib/core/turn-service';
import { buildCoreReport } from '@/lib/core/rules';
import { POST as turnRoute } from '@/app/api/v1/core/turns/route';
import { GET as stateRoute } from '@/app/api/v1/core/state/route';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(async () => ({
    ownerId: 'owner-1',
    organizationId: 'org_ai',
    role: 'owner',
    displayName: 'Owner',
  })),
}));

const owner = { organizationId: 'org_ai', actorId: 'owner-1' };

describe('Retired objective and recorded approval lifecycle', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    process.env.CORE_ENABLED = 'true';
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function rows(requestId: string) {
    const request = await db.prisma.coreRequest.findFirst({ where: { id: requestId } });
    const execution = await db.prisma.coreExecution.findFirst({ where: { requestId } });
    const approval = await db.prisma.coreApproval.findFirst({ where: { requestId } });
    const audits = await db.prisma.coreAuditEvent.findMany({ where: { requestId } });
    return { request, execution, approval, audits };
  }

  async function pending(key: string, conversation = false) {
    const now = new Date();
    const { record } = await dbIndex.createCoreRequest(db.prisma, {
      ...owner,
      source: 'owner',
      derivedDescription: 'Historical request',
      workflowId: conversation ? 'step6.readonly' : 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: key,
    });
    const execution = await dbIndex.createCoreExecution(db.prisma, {
      requestId: record.id,
      organizationId: owner.organizationId,
      method: 'browser-ai',
      engine: 'none',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: now,
    });
    await db.prisma.coreRequest.update({
      where: { id: record.id },
      data: { status: 'awaiting_approval' },
    });
    await db.prisma.coreExecution.update({
      where: { id: execution.id },
      data: { status: 'awaiting_approval' },
    });
    const approval = await db.prisma.coreApproval.create({
      data: {
        id: 'ap_' + key,
        ...owner,
        requestId: record.id,
        executionId: execution.id,
        stepIndex: 0,
        actionHash: 'a'.repeat(64),
        permissionsHash: 'b'.repeat(64),
        actionType: conversation ? 'conversation' : 'click',
        targetOrigin: 'https://example.invalid',
        targetPath: '/post',
        payloadHash: 'c'.repeat(64),
        summary: 'Historical approval.',
        decision: 'pending',
        expiresAt: new Date(now.getTime() + 600_000),
      },
    });
    return {
      requestId: record.id,
      pendingApproval: { approvalId: approval.id, actionHash: approval.actionHash },
    };
  }

  it.each(['synthetic-ai-browse', 'step6.readonly', 'unknown', undefined])(
    'refuses retired objective requests (%s) before any execution',
    async (capabilityId) => {
      const body = {
        idempotencyKey: 'retired-objective',
        kind: 'run',
        targetUrl: 'https://example.invalid',
        capabilityId,
        objective: 'Read a page',
      };
      const submit = (objective = body.objective) =>
        turnRoute(
          new Request('http://127.0.0.1/api/v1/core/turns', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, objective }),
          }),
        );
      const response = await submit();
      expect(response.status).toBe(201);
      const result = (await response.json()) as TurnPresentation;
      expect(result.status).toBe('failed');
      expect(result.outcomeKind).toBe('synthetic_objective_retired');
      expect(result.visibility.unresolved).toBe(false);
      expect(result.visibility.externalAction).toBe('none_recorded');
      const stored = await rows(result.requestId);
      expect(stored.execution?.status).toBe('failed');
      expect(stored.execution?.engine).toBe('none');
      expect(stored.execution?.stepCount).toBe(0);
      expect(stored.approval).toBeNull();
      expect(stored.request?.status).toBe('failed');
      const retry = await submit();
      expect(retry.status).toBe(200);
      expect(((await retry.json()) as TurnPresentation).requestId).toBe(result.requestId);
      expect(await db.prisma.coreExecution.count({ where: { requestId: result.requestId } })).toBe(
        1,
      );
      expect((await submit('A different objective')).status).toBe(409);
    },
  );

  it.each([false, true])(
    'records historical approval without acting (conversation=%s)',
    async (conversation) => {
      const paused = await pending('approve-once', conversation);
      const approved = await confirmTurn(owner, paused.pendingApproval, { db: db.prisma });
      expect(approved).toMatchObject({
        status: conversation ? 'completed' : 'outcome_uncertain',
        outcomeKind: conversation ? 'approval_confirmed' : 'outcome_uncertain',
      });
      const stored = await rows(paused.requestId);
      expect(stored.request?.status).toBe(stored.execution?.status);
      expect(stored.approval?.decision).toBe('approved');
      expect(stored.approval?.consumedAt).not.toBeNull();
      expect(stored.audits.filter((a) => a.action === 'step6_answer')).toHaveLength(
        conversation ? 1 : 0,
      );
      if (!conversation) expect(stored.execution?.errorClass).toBe('session_missing');
      expect(await confirmTurn(owner, paused.pendingApproval, { db: db.prisma })).toEqual({
        conflict: true,
      });
      await expect(
        performTurn(
          {
            ...owner,
            idempotencyKey: 'too-late-cancel',
            kind: 'cancel',
            parentRequestId: paused.requestId,
          },
          { db: db.prisma },
        ),
      ).rejects.toBeInstanceOf(CoreRequestFinishedError);
    },
  );

  it('refuses another owner, mismatched action hash, and rejected approval', async () => {
    const paused = await pending('bound-owner');
    const ports = { db: db.prisma };
    expect(
      await confirmTurn({ ...owner, actorId: 'another' }, paused.pendingApproval, ports),
    ).toEqual({
      conflict: true,
    });
    expect(
      await confirmTurn(owner, { ...paused.pendingApproval, actionHash: 'd'.repeat(64) }, ports),
    ).toEqual({
      conflict: true,
    });
    expect(await rejectTurn(owner, paused.pendingApproval, ports)).toMatchObject({
      status: 'cancelled',
    });
    expect(await confirmTurn(owner, paused.pendingApproval, ports)).toEqual({ conflict: true });
  });

  it('closes the approval, execution and request together when cancelled while waiting', async () => {
    const paused = await pending('cancel-wait');
    expect((await rows(paused.requestId)).request?.status).toBe('awaiting_approval');
    const cancelled = await performTurn(
      {
        ...owner,
        idempotencyKey: 'cancel-wait-cancel',
        kind: 'cancel',
        parentRequestId: paused.requestId,
      },
      { db: db.prisma },
    );
    expect(cancelled.status).toBe('completed');
    const stored = await rows(paused.requestId);
    expect(stored.request?.status).toBe('cancelled');
    expect(stored.execution?.status).toBe('cancelled');
    expect(stored.approval?.decision).not.toBe('pending');
    expect(await confirmTurn(owner, paused.pendingApproval, { db: db.prisma })).toEqual({
      conflict: true,
    });
  });

  it('does not click when confirm arrives after the approval expired', async () => {
    const paused = await pending('expired');
    await db.prisma.coreApproval.updateMany({
      where: { requestId: paused.requestId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const confirmed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma },
    );
    expect(confirmed).toEqual({ conflict: true });
    expect((await rows(paused.requestId)).approval?.consumedAt).toBeNull();
  });

  it('reports commitments separately from calculated cost', () => {
    const report = buildCoreReport({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
      requests: 1,
      executions: [],
      usage: [
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.2,
          measurementClass: 'estimated',
          commitmentState: 'outstanding',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.1,
          measurementClass: 'unavailable',
          commitmentState: 'uncertain',
        },
        {
          kind: 'ai_cost_commitment',
          quantity: null,
          costAmount: 0.05,
          measurementClass: 'estimated',
          commitmentState: 'settled',
        },
        {
          kind: 'calculated_cost',
          quantity: null,
          costAmount: 0.01,
          measurementClass: 'calculated',
          commitmentState: null,
        },
      ],
    });
    expect(report.commitments).toEqual({
      outstanding: 0.2,
      uncertain: 0.1,
      settledEstimated: 0.05,
    });
    expect(report.cost).toEqual({ amount: 0.01, label: 'calculated' });
  });

  it('does not cancel an execution when the request was already consumed', async () => {
    const paused = await pending('race-close');
    await db.prisma.coreRequest.update({
      where: { id: paused.requestId },
      data: { status: 'running' },
    });
    await db.prisma.coreExecution.updateMany({
      where: { requestId: paused.requestId },
      data: { status: 'running', continuationOwner: 'lease' },
    });
    const closed = await dbIndex.closeCancelledRun(db.prisma, {
      organizationId: owner.organizationId,
      requestId: paused.requestId,
      now: new Date(),
    });
    expect(closed.closed).toBe(true);
    const again = await dbIndex.closeCancelledRun(db.prisma, {
      organizationId: owner.organizationId,
      requestId: paused.requestId,
      now: new Date(),
    });
    expect(again.closed).toBe(false);
    const stored = await rows(paused.requestId);
    expect(stored.request?.status).toBe('cancelled');
    expect(stored.execution?.status).toBe('cancelled');
  });

  it('reports an expired approval, an open execution, and a missing execution as unresolved', async () => {
    const paused = await pending('state-expired');
    await db.prisma.coreApproval.updateMany({
      where: { requestId: paused.requestId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expired = await stateRoute(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${paused.requestId}`),
    );
    const expiredBody = (await expired.json()) as TurnPresentation;
    expect(expiredBody.visibility.unresolved).toBe(true);
    expect(expiredBody.visibility.externalAction).toBe('unknown');
    expect(expiredBody.visibility.waitingForApproval).toBe(false);

    await db.prisma.coreApproval.updateMany({
      where: { requestId: paused.requestId },
      data: { decision: 'rejected' },
    });
    await db.prisma.coreRequest.update({
      where: { id: paused.requestId },
      data: { status: 'failed' },
    });
    const open = await stateRoute(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${paused.requestId}`),
    );
    const openBody = (await open.json()) as TurnPresentation;
    expect(openBody.visibility.unresolved).toBe(true);
    expect(openBody.visibility.detail).toContain('nonterminal execution');

    const bare = await dbIndex.createCoreRequest(db.prisma, {
      organizationId: owner.organizationId,
      actorId: owner.actorId,
      source: 'owner',
      derivedDescription: 'running without an execution',
      workflowId: 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: 'state-running-none',
    });
    await dbIndex.markCoreRequestStatus(db.prisma, owner.organizationId, bare.record.id, 'running');
    const missing = await stateRoute(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${bare.record.id}`),
    );
    const missingBody = (await missing.json()) as TurnPresentation;
    expect(missingBody.status).toBe('running');
    expect(missingBody.visibility.unresolved).toBe(true);
    expect(missingBody.visibility.externalAction).toBe('unknown');
    expect(missingBody.status).not.toBe('completed');
  });

  it('leaves the execution open when the cancel write loses the request', async () => {
    const paused = await pending('count-zero');
    await db.prisma.coreRequest.update({
      where: { id: paused.requestId },
      data: { status: 'completed' },
    });
    const closed = await dbIndex.closeCancelledRun(db.prisma, {
      organizationId: owner.organizationId,
      requestId: paused.requestId,
      now: new Date(),
    });
    expect(closed.closed).toBe(false);
    const stored = await rows(paused.requestId);
    expect(stored.request?.status).toBe('completed');
    expect(stored.execution?.status).toBe('awaiting_approval');
    expect(stored.approval?.decision).toBe('pending');
  });
});
