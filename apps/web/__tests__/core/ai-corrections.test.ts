// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { dropHeldApprovalSession } from '@/lib/core/ai-turn';
import { confirmTurn, performFixtureTurn, type TurnPresentation } from '@/lib/core/turn-service';
import { FixtureWorld, type FixturePage } from '@/lib/core/fixture-session';
import { buildCoreReport } from '@/lib/core/rules';
import { SYNTHETIC_AI_BROWSE_CAPABILITY } from '@/lib/core/rules';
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
const prices = { 'mock-planner': { inputUsdPerToken: 1e-8, outputUsdPerToken: 1e-8 } };
const origin = 'http://127.0.0.1:9';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function formPages(token: string): FixturePage[] {
  return [
    {
      path: '/form',
      untrustedText: 'form',
      verificationText: null,
      elements: [
        {
          selector: '#submit',
          role: 'button',
          accessibleName: 'Submit',
          identity: 'submit-1',
          formAction: '/done',
          formMethod: 'post',
          consequential: false,
        },
      ],
    },
    {
      path: '/done',
      untrustedText: 'done',
      verificationText: token,
      elements: [],
    },
  ];
}

describe('WP-AGENT-1 corrected lifecycle', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await openLoopbackDatabase();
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

  function run(key: string, world: FixtureWorld, script: unknown[]) {
    let index = 0;
    return performFixtureTurn(
      {
        ...owner,
        idempotencyKey: key,
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => world.open(),
        planner: async () => {
          const action = script[index++];
          if (!action) throw new Error('planner exhausted');
          return action;
        },
      },
    );
  }

  async function rows(requestId: string) {
    const request = await db.prisma.coreRequest.findFirst({ where: { id: requestId } });
    const execution = await db.prisma.coreExecution.findFirst({ where: { requestId } });
    const approval = await db.prisma.coreApproval.findFirst({ where: { requestId } });
    const audits = await db.prisma.coreAuditEvent.findMany({ where: { requestId } });
    return { request, execution, approval, audits };
  }

  it('refuses an unknown capability before any planner call and does not call it unresolved', async () => {
    const calls = { n: 0 };
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('nope') });
    const result = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'refuse-1',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'not-a-real-capability',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => world.open(),
        planner: async () => {
          calls.n += 1;
          return { type: 'finish', claim: 'x' };
        },
      },
    );
    expect(calls.n).toBe(0);
    expect(result.status).toBe('failed');
    expect(result.visibility.unresolved).toBe(false);
    expect(result.visibility.externalAction).toBe('none_recorded');
    const stored = await rows(result.requestId);
    expect(stored.execution?.status).toBe('failed');
    expect(stored.request?.status).toBe('failed');
    const state = await stateRoute(
      new Request(`http://127.0.0.1/api/v1/core/state?requestId=${result.requestId}`),
    );
    const body = (await state.json()) as TurnPresentation;
    expect(body.visibility.unresolved).toBe(false);
    expect(Object.keys(body.visibility).sort()).toEqual([
      'detail',
      'externalAction',
      'unresolved',
      'waitingForApproval',
    ]);
  });

  it('stops an off-origin objective before the planner runs', async () => {
    const calls = { n: 0 };
    const result = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'policy-1',
        kind: 'run',
        targetUrl: 'https://evil.example/phish',
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => {
          throw new Error('browser');
        },
        planner: async () => {
          calls.n += 1;
          return { type: 'finish', claim: 'x' };
        },
      },
    );
    expect(calls.n).toBe(0);
    expect(result.outcomeKind).toBe('origin_denied');
    const stored = await rows(result.requestId);
    expect(stored.request?.status).toBe('failed');
    expect(stored.execution?.status).toBe('failed');
  });

  it('keeps request and execution uncertain together when the planner throws', async () => {
    const world = new FixtureWorld({
      origin,
      startPath: '/read',
      pages: [
        {
          path: '/read',
          untrustedText: 'value',
          verificationText: 'alpha',
          elements: [],
        },
      ],
    });
    const result = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'throw-1',
        kind: 'run',
        targetUrl: `${origin}/read`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => world.open(),
        planner: async () => {
          throw new Error('injected');
        },
      },
    );
    const stored = await rows(result.requestId);
    expect(stored.request?.status).toBe(stored.execution?.status);
    expect(stored.request?.status).toBe('outcome_uncertain');
    expect(result.visibility.unresolved).toBe(false);
    expect(result.visibility.externalAction).toBe('unknown');
  });

  it('closes the approval, execution and request together when cancelled while waiting', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('cancel-wait', world, [{ type: 'click', selector: '#submit' }]);
    expect(paused.status).toBe('awaiting_approval');
    const cancelled = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'cancel-wait-cancel',
        kind: 'cancel',
        parentRequestId: paused.requestId,
      },
      { db: db.prisma, prices },
    );
    expect(cancelled.status).toBe('completed');
    const stored = await rows(paused.requestId);
    expect(stored.request?.status).toBe('cancelled');
    expect(stored.execution?.status).toBe('cancelled');
    expect(stored.approval?.decision).not.toBe('pending');
    expect(world.submitCount).toBe(0);
  });

  it('does not click when confirm arrives after the approval expired', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('expired', world, [{ type: 'click', selector: '#submit' }]);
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
      { db: db.prisma, sessionFor: () => world.open() },
    );
    expect('conflict' in confirmed).toBe(false);
    if ('conflict' in confirmed) return;
    expect(confirmed.outcomeKind).toBe('approval_expired');
    expect(confirmed.status).not.toBe('completed');
    expect(world.submitCount).toBe(0);
  });

  it('fails closed for a non-click approved action and does not execute it', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('nonclick', world, [{ type: 'click', selector: '#submit' }]);
    await db.prisma.coreApproval.updateMany({
      where: { requestId: paused.requestId },
      data: { actionType: 'type' },
    });
    const confirmed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, sessionFor: () => world.open() },
    );
    expect('conflict' in confirmed).toBe(false);
    if ('conflict' in confirmed) return;
    expect(confirmed.outcomeKind).toBe('outcome_uncertain');
    expect(world.submitCount).toBe(0);
    const stored = await rows(paused.requestId);
    expect(stored.execution?.errorClass).toBe('unsupported_consequential_action');
    expect(stored.audits.some((row) => row.action === 'approval_consumed')).toBe(true);
  });

  it('reports unknown external action when the fixture outcome does not match', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('expected') });
    const original = world.trustedOutcome.bind(world);
    world.trustedOutcome = () => 'other-token';
    void original;
    const paused = await run('mismatch', world, [{ type: 'click', selector: '#submit' }]);
    const confirmed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, sessionFor: () => world.open() },
    );
    expect('conflict' in confirmed).toBe(false);
    if ('conflict' in confirmed) return;
    expect(confirmed.outcomeKind).toBe('outcome_uncertain');
    expect(confirmed.visibility.externalAction).toBe('unknown');
    expect(confirmed.status).not.toBe('failed');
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
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('race-close', world, [{ type: 'click', selector: '#submit' }]);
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

  async function expectTogether(result: TurnPresentation) {
    const stored = await rows(result.requestId);
    expect(stored.execution).not.toBeNull();
    expect(stored.request?.status).toBe(stored.execution?.status);
    expect(stored.request?.status).not.toBe('completed');
    expect(['pending', 'running', 'awaiting_approval']).not.toContain(stored.execution?.status);
    expect(result.status).not.toBe('completed');
    return stored;
  }

  it('keeps request and execution together when an awaited step throws', async () => {
    const calls = { planner: 0, session: 0 };
    const observe = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const observeResult = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'inject-observe',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => {
          calls.session += 1;
          const session = observe.open();
          return {
            origin: session.origin,
            trustedOutcome: () => session.trustedOutcome!(),
            observe: () => Promise.reject(new Error('injected observe')),
            act: (action) => session.act(action),
            close: () => session.close(),
          };
        },
        planner: async () => {
          calls.planner += 1;
          return { type: 'finish', claim: 'x' };
        },
      },
    );
    await expectTogether(observeResult);
    expect(calls.planner).toBe(0);

    await expect(
      performFixtureTurn(
        {
          ...owner,
          idempotencyKey: 'inject-session',
          kind: 'run',
          targetUrl: `${origin}/form`,
          capabilityId: 'synthetic-ai-browse',
        },
        {
          db: db.prisma,
          prices,
          sessionFor: () => {
            throw new Error('injected session');
          },
          planner: async () => ({ type: 'finish', claim: 'x' }),
        },
      ),
    ).rejects.toThrow('injected session');
    const sessionRequest = await db.prisma.coreRequest.findFirst({
      where: { idempotencyKey: 'inject-session' },
    });
    expect(sessionRequest?.status).toBe('outcome_uncertain');
    const sessionExecution = await db.prisma.coreExecution.findFirst({
      where: { requestId: sessionRequest?.id },
    });
    expect(sessionExecution?.status).toBe('outcome_uncertain');

    const read = new FixtureWorld({
      origin,
      startPath: '/form',
      pages: [
        {
          path: '/form',
          untrustedText: 'form',
          verificationText: null,
          elements: [
            {
              selector: '#read',
              role: 'link',
              accessibleName: 'Read',
              identity: 'read-1',
              formAction: null,
              formMethod: null,
              consequential: true,
            },
          ],
        },
      ],
    });
    const wrapped = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'inject-act-2',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => {
          const session = read.open();
          return {
            origin: session.origin,
            trustedOutcome: () => session.trustedOutcome!(),
            observe: () => session.observe(),
            act: () => Promise.reject(new Error('injected act')),
            close: () => session.close(),
          };
        },
        planner: async () => ({ type: 'click', selector: '#read' }),
      },
    );
    await expectTogether(wrapped);
    expect(read.submitCount).toBe(0);

    let openedSessions = 0;
    const verify = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const verified = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'inject-verify',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      {
        db: db.prisma,
        prices,
        sessionFor: () => {
          openedSessions += 1;
          if (openedSessions > 1) throw new Error('injected verification');
          return verify.open();
        },
        planner: async () => ({ type: 'finish', claim: sha256('tok') }),
      },
    );
    expect(openedSessions).toBe(1);
    expect(verified.status).toBe('outcome_uncertain');
    const verifyRequest = await db.prisma.coreRequest.findFirst({
      where: { idempotencyKey: 'inject-verify' },
    });
    expect(verifyRequest?.status).toBe('outcome_uncertain');
    const verifyExecution = await db.prisma.coreExecution.findFirst({
      where: { requestId: verifyRequest?.id },
    });
    expect(verifyExecution?.status).toBe('outcome_uncertain');
  });

  it('refuses an instruction-check failure before any planner or browser call', async () => {
    const calls = { planner: 0, session: 0 };
    const result = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'instruction-missing',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'unpinned-ai',
      },
      {
        db: db.prisma,
        prices,
        registry: [
          {
            ...SYNTHETIC_AI_BROWSE_CAPABILITY,
            id: 'unpinned-ai',
            instructions: 'This text is not a catalog instruction.',
          },
        ],
        sessionFor: () => {
          calls.session += 1;
          throw new Error('browser');
        },
        planner: async () => {
          calls.planner += 1;
          return { type: 'finish', claim: 'x' };
        },
      },
    );
    expect(calls.planner).toBe(0);
    expect(calls.session).toBe(0);
    expect(result.outcomeKind).toBe('missing');
    const stored = await expectTogether(result);
    expect(stored.request?.status).toBe('failed');
    expect(stored.execution?.status).toBe('failed');
  });

  it('fails each pre-delegation site without leaving the rows disagreed', async () => {
    const budget = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'pre-budget',
        kind: 'run',
        objective: 'classify this objective',
      },
      {
        db: db.prisma,
        planner: async () => {
          throw new Error('planner should not run');
        },
      },
    );
    expect(budget.outcomeKind).toBe('budget_breach');
    await expectTogether(budget);

    const unconfigured = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'pre-unconfigured',
        kind: 'run',
        objective: 'classify this objective',
      },
      { db: db.prisma, prices },
    );
    expect(unconfigured.outcomeKind).toBe('planner_unconfigured');
    await expectTogether(unconfigured);

    const thrown = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'pre-throw',
        kind: 'run',
        objective: 'classify this objective',
      },
      {
        db: db.prisma,
        prices,
        planner: async () => {
          throw new Error('injected classification');
        },
      },
    );
    expect(thrown.outcomeKind).toBe('outcome_uncertain');
    await expectTogether(thrown);

    const clarification = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'pre-clarify',
        kind: 'run',
        objective: 'classify this objective',
      },
      {
        db: db.prisma,
        prices,
        planner: async () => ({ capabilityId: 'not-registered' }),
      },
    );
    expect(clarification.outcomeKind).toBe('clarification');
    await expectTogether(clarification);

    const unsupported = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'pre-deterministic',
        kind: 'cancel',
        capabilityId: 'synthetic-page-read',
        targetUrl: `${origin}/form`,
      },
      {
        db: db.prisma,
        prices,
        planner: async () => ({ type: 'finish', claim: 'x' }),
      },
    );
    expect(unsupported.outcomeKind).toBe('unsupported-capability');
    await expectTogether(unsupported);

    const noPlanner = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'pre-no-planner',
        kind: 'run',
        targetUrl: `${origin}/form`,
        capabilityId: 'synthetic-ai-browse',
      },
      { db: db.prisma, prices },
    );
    expect(noPlanner.outcomeKind).toBe('planner_unconfigured');
    await expectTogether(noPlanner);
  });

  it('reports an expired approval, an open execution, and a missing execution as unresolved', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('state-expired', world, [{ type: 'click', selector: '#submit' }]);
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

  it('does not click when cancel and confirm are interleaved', async () => {
    const first = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('interleave-cancel', first, [{ type: 'click', selector: '#submit' }]);
    await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'interleave-cancel-turn',
        kind: 'cancel',
        parentRequestId: paused.requestId,
      },
      { db: db.prisma },
    );
    const afterCancel = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, sessionFor: () => first.open() },
    );
    expect(afterCancel).toEqual({ conflict: true });
    expect(first.submitCount).toBe(0);

    const second = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const live = await run('interleave-confirm', second, [{ type: 'click', selector: '#submit' }]);
    const confirmed = await confirmTurn(
      owner,
      {
        approvalId: live.pendingApproval?.approvalId ?? '',
        actionHash: live.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, sessionFor: () => second.open() },
    );
    expect('conflict' in confirmed).toBe(false);
    const late = await performFixtureTurn(
      {
        ...owner,
        idempotencyKey: 'interleave-late-cancel',
        kind: 'cancel',
        parentRequestId: live.requestId,
      },
      { db: db.prisma },
    );
    const stored = await rows(live.requestId);
    expect(stored.request?.status).toBe('completed');
    expect(late.requestId).not.toBe('');
  });

  it('reports unknown external action when verification is missing after the click', async () => {
    const pages = formPages('ignored');
    pages[1] = { ...pages[1]!, verificationText: null };
    const missing = new FixtureWorld({ origin, startPath: '/form', pages });
    const paused = await run('missing-verify', missing, [{ type: 'click', selector: '#submit' }]);
    const confirmed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma, sessionFor: () => missing.open() },
    );
    expect('conflict' in confirmed).toBe(false);
    if ('conflict' in confirmed) return;
    expect(confirmed.outcomeKind).toBe('outcome_uncertain');
    expect(confirmed.status).not.toBe('failed');
    expect(confirmed.visibility.externalAction).toBe('unknown');
    const stored = await rows(paused.requestId);
    expect(stored.execution?.errorClass).toBe('verification_uncertain');
    expect(stored.audits.some((row) => row.action === 'approval_consumed')).toBe(true);
  });

  it('settles a session failure after consume inside the recovery try', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('consume-gap', world, [{ type: 'click', selector: '#submit' }]);
    const execution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: paused.requestId },
    });
    dropHeldApprovalSession(execution.id);
    const confirmed = await confirmTurn(
      owner,
      {
        approvalId: paused.pendingApproval?.approvalId ?? '',
        actionHash: paused.pendingApproval?.actionHash ?? '',
      },
      { db: db.prisma },
    );
    expect('conflict' in confirmed).toBe(false);
    if ('conflict' in confirmed) return;
    expect(confirmed.outcomeKind).toBe('outcome_uncertain');
    const stored = await rows(paused.requestId);
    expect(stored.request?.status).toBe('outcome_uncertain');
    expect(stored.execution?.status).toBe('outcome_uncertain');
    expect(stored.execution?.errorClass).toBe('session_lost');
    expect(world.submitCount).toBe(0);
    expect(stored.audits.some((row) => row.action === 'approval_consumed')).toBe(true);
  });

  it('leaves the execution open when the cancel write loses the request', async () => {
    const world = new FixtureWorld({ origin, startPath: '/form', pages: formPages('tok') });
    const paused = await run('count-zero', world, [{ type: 'click', selector: '#submit' }]);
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

void SYNTHETIC_AI_BROWSE_CAPABILITY;

async function openLoopbackDatabase(): Promise<TestDatabase> {
  const raw = process.env.AICAA_PG_CONCURRENCY_URL;
  if (!raw) return createTestDatabase();
  const host = new URL(raw).hostname.toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error('AICAA_PG_CONCURRENCY_URL must be loopback');
  }
  const { createPrismaClient } = await import('@aicaa/db');
  const prisma = createPrismaClient(raw);
  await prisma.$executeRawUnsafe(
    `DO $$ DECLARE row record; BEGIN
      FOR row IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      LOOP EXECUTE 'TRUNCATE TABLE ' || quote_ident(row.tablename) || ' CASCADE'; END LOOP;
    END $$;`,
  );
  return {
    prisma,
    pglite: null as unknown as TestDatabase['pglite'],
    close: async () => {
      await prisma.$disconnect();
    },
  };
}
