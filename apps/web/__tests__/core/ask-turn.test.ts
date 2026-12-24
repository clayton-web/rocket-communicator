// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { durableSpendSql, parseDurableSpendRow, SPEND_LIMITS_OFF } from '@aicaa/rocket-core';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import {
  ASK_CONTEXT_INTRO,
  ASK_MESSAGE_MAX,
  ASK_MESSAGE_MAX_LEGACY,
  askDescription,
  assembleAskPrompt,
  ownerMessageFrom,
} from '@/lib/core/ask';
import { STEP6_OBJECTIVE_CAP, step6ConversationPrompt } from '@/lib/core/step6-queue';
import { performTurn } from '@/lib/core/turn-service';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setOperationalLogSinkForTests } from '@/lib/observability/log';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as state } from '@/app/api/v1/core/state/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import { sha256Hex } from '@/lib/core/digest';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_ask_1',
  role: 'owner' as const,
  displayName: 'Owner',
};

function post(body: unknown): Request {
  return new Request('http://127.0.0.1/api/v1/core/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function get(path: string): Request {
  return new Request(`http://127.0.0.1${path}`);
}

describe('ask prompt assembly', () => {
  it('keeps the message first, adds earlier turns oldest first, and stays inside the worker cap', () => {
    const built = assembleAskPrompt('Which units are vacant?', [
      { requestId: 'cr_new', message: 'And on Birney?', answer: 'Two on Birney.' },
      { requestId: 'cr_old', message: 'How many units?', answer: 'Twelve units.' },
    ]);
    expect(built.prompt.startsWith('Owner:\nWhich units are vacant?')).toBe(true);
    expect(built.prompt).toContain(ASK_CONTEXT_INTRO);
    expect(built.prompt.indexOf('How many units?')).toBeLessThan(
      built.prompt.indexOf('And on Birney?'),
    );
    expect(built.included).toEqual(['cr_old', 'cr_new']);
    expect(built.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
  });

  it('drops older context first when the message is long, and never exceeds the cap', () => {
    const message = 'M'.repeat(ASK_MESSAGE_MAX_LEGACY);
    const recent = Array.from({ length: 6 }, (_, index) => ({
      requestId: `cr_${index}`,
      message: 'Q'.repeat(400),
      answer: 'A'.repeat(900),
    }));
    const built = assembleAskPrompt(message, recent);
    expect(built.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
    expect(built.prompt.startsWith(`Owner:\n${message}`)).toBe(true);
    const roomy = assembleAskPrompt('short', recent);
    expect(roomy.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
    expect(roomy.included.at(-1)).toBe('cr_0');
    expect(roomy.included.length).toBeLessThan(6);
  });

  it('recovers the owner message only when it matches the recorded digest', () => {
    const message = 'Summarize the strata minutes.';
    const prompt = assembleAskPrompt(message, [
      { requestId: 'cr_a', message: 'x', answer: 'y' },
    ]).prompt;
    expect(ownerMessageFrom(prompt, askDescription(message))).toBe(message);
    expect(
      ownerMessageFrom(prompt.replace('strata', 'Strata'), askDescription(message)),
    ).toBeNull();
    expect(ownerMessageFrom(null, askDescription(message))).toBeNull();
    const legacy = step6ConversationPrompt('What is the vacancy rate?', 'Prior text.');
    expect(
      ownerMessageFrom(
        legacy,
        `step6.readonly v1; objective ${sha256Hex('What is the vacancy rate?')}`,
      ),
    ).toBe('What is the vacancy rate?');
  });
});

describe('ask turn and conversation routes', () => {
  let db: TestDatabase;
  let lines: string[];

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    lines = [];
    setOperationalLogSinkForTests((line) => {
      lines.push(line);
    });
  });

  afterEach(async () => {
    setOperationalLogSinkForTests(null);
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function queuedPrompt(requestId: string): Promise<string> {
    const rows = await db.prisma.$queryRawUnsafe<
      Array<{ capability_id: string; provider: string; model_id: string; turns: unknown }>
    >(
      `SELECT capability_id, provider, model_id, turns FROM execution_task_queue WHERE task_id = $1 AND control IS NULL`,
      requestId,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.capability_id).toBe('step6.readonly');
    const turns = rows[0]?.turns as Array<{ signals: { domText: string } }>;
    return turns[0]?.signals.domText ?? '';
  }

  async function answer(requestId: string, text: string, at: string): Promise<void> {
    await db.prisma.coreAuditEvent.create({
      data: {
        id: `ca_answer_${requestId}`,
        organizationId: owner.organizationId,
        actorKind: 'system',
        action: 'step6_answer',
        outcome: 'recorded',
        requestId,
        note: text,
        recordedAt: new Date(at),
      },
    });
    await dbRuntime.markCoreRequestStatus(db.prisma, owner.organizationId, requestId, 'completed');
  }

  async function ask(key: string, message: string, parentRequestId?: string) {
    const response = await turn(
      post({ idempotencyKey: key, kind: 'ask', message, parentRequestId }),
    );
    return { response, body: await response.json() };
  }

  it('queues one read-only worker answer, replays duplicates, and stores no raw text on Core rows', async () => {
    const message = 'Which tenancies renew in January?';
    const first = await ask('ask-key-0001', message);
    expect(first.response.status).toBe(201);
    expect(first.body.status).toBe('running');
    expect(first.body.workflowId).toBe('step6.readonly');
    expect(first.body.parentRequestId).toBeNull();
    const again = await ask('ask-key-0001', message);
    expect(again.response.status).toBe(200);
    expect(again.body.requestId).toBe(first.body.requestId);
    expect(again.body.created).toBe(false);

    expect(await queuedPrompt(first.body.requestId)).toBe(`Owner:\n${message}`);
    expect(await db.prisma.coreRequest.count()).toBe(1);
    expect(await db.prisma.coreExecution.count()).toBe(1);
    const execution = await db.prisma.coreExecution.findFirst();
    expect(execution?.modelProvider).toBe('openai');
    expect(execution?.modelId).toBe('gpt-6.2-sol');
    expect(execution?.method).toBe('browser-ai');
    expect(await db.prisma.coreUsageRecord.count()).toBe(0);

    const request = await db.prisma.coreRequest.findFirst();
    expect(request?.derivedDescription).toBe(askDescription(message));
    expect(request?.derivedDescription).not.toContain('tenancies');
    const audits = await db.prisma.coreAuditEvent.findMany({ orderBy: { recordedAt: 'asc' } });
    expect(audits.map((row) => row.action)).toEqual(['turn_accepted', 'ask_enqueued']);
    for (const row of audits) expect(row.note).not.toContain('tenancies');

    const conflict = await ask('ask-key-0001', 'A different question');
    expect(conflict.response.status).toBe(409);
  });

  it('validates the message and the parent', async () => {
    expect((await ask('ask-key-empty', '   ')).response.status).toBe(400);
    expect((await ask('ask-key-long', 'x'.repeat(ASK_MESSAGE_MAX + 1))).response.status).toBe(400);
    const missing = await ask('ask-key-orphan', 'Hello?', 'cr_does_not_exist');
    expect(missing.response.status).toBe(404);
    const foreign = await dbRuntime.createCoreRequest(db.prisma, {
      organizationId: 'org_other',
      actorId: 'owner-9',
      source: 'owner',
      derivedDescription: askDescription('theirs'),
      workflowId: 'step6.readonly',
      workflowVersion: '1',
      idempotencyKey: 'foreign-0001',
    });
    const isolated = await ask('ask-key-foreign', 'Hello?', foreign.record.id);
    expect(isolated.response.status).toBe(404);
    expect(
      await db.prisma.coreRequest.count({ where: { organizationId: owner.organizationId } }),
    ).toBe(0);
  });

  it('accepts a pasted ask up to ASK_MESSAGE_MAX and recovers the owner text', async () => {
    const message = 'E'.repeat(ASK_MESSAGE_MAX);
    const accepted = await ask('ask-key-paste', message);
    expect(accepted.response.status).toBe(201);
    expect(
      ownerMessageFrom(await queuedPrompt(accepted.body.requestId), askDescription(message)),
    ).toBe(message);
  });

  it('assembles recent turns of the same conversation and links past cancelled turns', async () => {
    const a = await ask('ask-chain-a1', 'How many units are at 535 E Keith?');
    await answer(a.body.requestId, 'There are 12 units.', '2026-12-15T20:00:00.000Z');
    const b = await ask('ask-chain-b1', 'Draft a vacancy note', a.body.requestId);
    expect(b.body.parentRequestId).toBe(a.body.requestId);
    const cancel = await turn(
      post({
        idempotencyKey: 'ask-chain-cancel',
        kind: 'cancel',
        parentRequestId: b.body.requestId,
      }),
    );
    expect(cancel.status).toBe(201);
    const cancelBody = await cancel.json();

    // Android rc3 sends the id it last saw: the cancelled turn or the cancel turn itself.
    const c = await ask('ask-chain-c1', 'Which are vacant?', b.body.requestId);
    expect(c.body.parentRequestId).toBe(a.body.requestId);
    const d = await ask('ask-chain-d1', 'And next month?', cancelBody.requestId);
    expect(d.body.parentRequestId).toBe(a.body.requestId);

    const prompt = await queuedPrompt(c.body.requestId);
    expect(prompt.startsWith('Owner:\nWhich are vacant?')).toBe(true);
    expect(prompt).toContain('Owner: How many units are at 535 E Keith?');
    expect(prompt).toContain('Rocket: There are 12 units.');
    expect(prompt).not.toContain('Draft a vacancy note');
    const execution = await db.prisma.coreExecution.findFirst({
      where: { requestId: c.body.requestId },
    });
    expect(execution?.contextRefs).toEqual({ conversationRequestIds: [a.body.requestId] });
    expect(execution?.contextDigest).toBe(sha256Hex(prompt));
  });

  it('links an existing step6 follow-up past a cancelled run', async () => {
    const base = { organizationId: owner.organizationId, actorId: owner.ownerId };
    const first = await performTurn(
      {
        ...base,
        idempotencyKey: 'legacy-run-1',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: 'First',
        targetUrl: 'http://127.0.0.1:9/x',
      },
      { db: db.prisma },
    );
    await answer(first.requestId, 'First answer.', '2026-12-15T20:00:00.000Z');
    const second = await performTurn(
      {
        ...base,
        idempotencyKey: 'legacy-run-2',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: 'Second',
        parentRequestId: first.requestId,
        targetUrl: 'http://127.0.0.1:9/x',
      },
      { db: db.prisma },
    );
    await performTurn(
      {
        ...base,
        idempotencyKey: 'legacy-cancel-2',
        kind: 'cancel',
        parentRequestId: second.requestId,
      },
      { db: db.prisma },
    );
    const third = await performTurn(
      {
        ...base,
        idempotencyKey: 'legacy-run-3',
        kind: 'run',
        capabilityId: 'step6.readonly',
        objective: 'Third',
        parentRequestId: second.requestId,
        targetUrl: 'http://127.0.0.1:9/x',
      },
      { db: db.prisma },
    );
    const stored = await db.prisma.coreRequest.findFirst({ where: { id: third.requestId } });
    expect(stored?.parentId).toBe(first.requestId);
    expect(await queuedPrompt(third.requestId)).toContain('First answer.');
  });

  it('refuses cancel on a completed request with 409 and keeps the replay of an earlier cancel', async () => {
    const a = await ask('ask-cancel-a1', 'Status of 1587 Hammond?');
    const early = post({
      idempotencyKey: 'ask-cancel-early',
      kind: 'cancel',
      parentRequestId: a.body.requestId,
    });
    const accepted = await turn(early);
    expect(accepted.status).toBe(201);

    const b = await ask('ask-cancel-b1', 'Another question');
    await answer(b.body.requestId, 'Done.', '2026-12-15T20:00:00.000Z');
    const before = await db.prisma.coreRequest.count();
    const late = await turn(
      post({
        idempotencyKey: 'ask-cancel-late',
        kind: 'cancel',
        parentRequestId: b.body.requestId,
      }),
    );
    expect(late.status).toBe(409);
    expect((await late.json()).error).toMatchObject({
      code: 'ALREADY_TERMINAL',
      message: 'That request already completed. There is nothing to cancel.',
    });
    expect(await db.prisma.coreRequest.count()).toBe(before);
    const completed = await db.prisma.coreRequest.findFirst({ where: { id: b.body.requestId } });
    expect(completed?.status).toBe('completed');

    const replay = await turn(
      post({
        idempotencyKey: 'ask-cancel-early',
        kind: 'cancel',
        parentRequestId: a.body.requestId,
      }),
    );
    expect(replay.status).toBe(200);
  });

  it.each([
    ['failed', 'That request already failed. There is nothing to cancel.'],
    [
      'outcome_uncertain',
      'That request already ended and its outcome is uncertain. There is nothing to cancel.',
    ],
  ] as const)(
    'refuses cancel on a request in status %s with ALREADY_TERMINAL and changes nothing',
    async (status, message) => {
      const a = await ask(`ask-terminal-${status}`, 'Finished question');
      await db.prisma.coreRequest.update({ where: { id: a.body.requestId }, data: { status } });
      const target = await db.prisma.coreRequest.findFirstOrThrow({
        where: { id: a.body.requestId },
      });
      const counts = async () => ({
        requests: await db.prisma.coreRequest.count(),
        executions: await db.prisma.coreExecution.count(),
        audits: await db.prisma.coreAuditEvent.count(),
        queue: Number(
          (
            await db.prisma.$queryRawUnsafe<Array<{ n: number }>>(
              'SELECT COUNT(*)::int AS n FROM execution_task_queue',
            )
          )[0]?.n,
        ),
      });
      const before = await counts();
      const refused = await turn(
        post({
          idempotencyKey: `ask-terminal-cancel-${status}`,
          kind: 'cancel',
          parentRequestId: a.body.requestId,
        }),
      );
      expect(refused.status).toBe(409);
      expect((await refused.json()).error).toMatchObject({ code: 'ALREADY_TERMINAL', message });
      expect(await counts()).toEqual(before);
      const after = await db.prisma.coreRequest.findFirstOrThrow({
        where: { id: a.body.requestId },
      });
      expect(after.status).toBe(status);
      expect(after.updatedAt.getTime()).toBe(target.updatedAt.getTime());
    },
  );

  it('isolates conversation history by user and organization', async () => {
    const a = await ask('ask-iso-a1', 'Private question');
    await answer(a.body.requestId, 'Private answer', '2026-12-15T20:00:00.000Z');
    const path = `/api/v1/core/conversation?requestId=${a.body.requestId}`;
    expect((await conversation(get(path))).status).toBe(200);

    vi.mocked(requireOwnerSession).mockResolvedValue({ ...owner, ownerId: 'owner-2' });
    const sameOrgOtherUser = await conversation(get(path));
    expect(sameOrgOtherUser.status).toBe(404);
    expect(JSON.stringify(await sameOrgOtherUser.json())).not.toContain('Private');
    const borrowed = await ask('ask-iso-borrow', 'Use their context', a.body.requestId);
    expect(borrowed.response.status).toBe(404);

    vi.mocked(requireOwnerSession).mockResolvedValue({ ...owner, organizationId: 'org_other' });
    const otherOrg = await conversation(get(path));
    expect(otherOrg.status).toBe(404);
    expect(JSON.stringify(await otherOrg.json())).not.toContain('Private');

    vi.mocked(requireOwnerSession).mockResolvedValue(null);
    const anonymous = await conversation(get(path));
    expect(anonymous.status).toBe(401);
    expect(JSON.stringify(await anonymous.json())).not.toContain('Private');
  });

  it('scopes the state read and follow-up parents to the signed-in user (review F5)', async () => {
    const a = await ask('ask-actor-a1', 'Private question');
    await answer(a.body.requestId, 'Private answer', '2026-12-15T20:00:00.000Z');
    const path = `/api/v1/core/state?requestId=${a.body.requestId}`;
    // The owner (Android rc3's single actor) reads it as before.
    const own = await state(get(path));
    expect(own.status).toBe(200);
    expect((await own.json()).answer).toBe('Private answer');

    vi.mocked(requireOwnerSession).mockResolvedValue({ ...owner, ownerId: 'owner-2' });
    const missing = await state(get('/api/v1/core/state?requestId=cr_does_not_exist'));
    const missingBody = await missing.json();
    const other = await state(get(path));
    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
    const otherBody = await other.json();
    // Same code, message and shape as a missing request (only per-call ids differ).
    expect(otherBody.error.code).toBe('NOT_FOUND');
    expect(otherBody.error.message).toBe(missingBody.error.message);
    expect(Object.keys(otherBody.error).sort()).toEqual(Object.keys(missingBody.error).sort());
    expect(Object.keys(otherBody).sort()).toEqual(Object.keys(missingBody).sort());
    expect(JSON.stringify(otherBody)).not.toContain('Private');

    // A step6 run cannot take another user's request as its parent.
    const otherActor = { organizationId: owner.organizationId, actorId: 'owner-2' };
    const run = (key: string, parentRequestId: string) =>
      performTurn(
        {
          ...otherActor,
          idempotencyKey: key,
          kind: 'run',
          capabilityId: 'step6.readonly',
          objective: 'Continue',
          parentRequestId,
          targetUrl: 'http://127.0.0.1:9/synthetic',
        },
        { db: db.prisma },
      );
    await expect(run('run-actor-borrow', a.body.requestId)).rejects.toThrow(
      'Core request was not found in this organization.',
    );
    await expect(run('run-actor-missing', 'cr_does_not_exist')).rejects.toThrow(
      'Core request was not found in this organization.',
    );
    // An ask cannot either (unchanged).
    expect((await ask('ask-actor-borrow', 'Use theirs', a.body.requestId)).response.status).toBe(
      404,
    );
    // Cancel never answers ALREADY_TERMINAL for another user's request.
    const cancel = await turn(
      post({
        idempotencyKey: 'cancel-actor-b1',
        kind: 'cancel',
        parentRequestId: a.body.requestId,
      }),
    );
    expect(cancel.status).not.toBe(409);
    expect(JSON.stringify(await cancel.json())).not.toContain('ALREADY_TERMINAL');
    const after = await db.prisma.coreRequest.findFirstOrThrow({ where: { id: a.body.requestId } });
    expect(after.status).toBe('completed');
    expect(
      await db.prisma.coreRequest.count({
        where: { actorId: 'owner-2', workflowId: 'step6.readonly' },
      }),
    ).toBe(0);

    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    expect((await state(get(path))).status).toBe(200);
  });

  it('reads the conversation newest first, paginated, and only for the owner', async () => {
    const a = await ask('ask-conv-a1', 'First question');
    await answer(a.body.requestId, 'First answer', '2026-12-15T20:00:00.000Z');
    const b = await ask('ask-conv-b1', 'Second question', a.body.requestId);
    await answer(b.body.requestId, 'Second answer', '2026-12-15T20:01:00.000Z');
    const c = await ask('ask-conv-c1', 'Third question', b.body.requestId);

    const page = await conversation(
      get(`/api/v1/core/conversation?requestId=${c.body.requestId}&limit=2`),
    );
    expect(page.status).toBe(200);
    const first = await page.json();
    expect(first.items.map((item: { requestId: string }) => item.requestId)).toEqual([
      c.body.requestId,
      b.body.requestId,
    ]);
    expect(first.items[0]).toMatchObject({
      kind: 'ask',
      status: 'running',
      message: 'Third question',
      answer: null,
      parentRequestId: b.body.requestId,
    });
    expect(first.items[1]).toMatchObject({ message: 'Second question', answer: 'Second answer' });
    expect(first.nextCursor).toBe(a.body.requestId);

    const older = await conversation(
      get(`/api/v1/core/conversation?requestId=${c.body.requestId}&cursor=${first.nextCursor}`),
    );
    const second = await older.json();
    expect(second.items).toHaveLength(1);
    expect(second.items[0]).toMatchObject({ message: 'First question', answer: 'First answer' });
    expect(second.nextCursor).toBeNull();

    expect((await conversation(get('/api/v1/core/conversation'))).status).toBe(400);
    vi.mocked(requireOwnerSession).mockResolvedValue({ ...owner, organizationId: 'org_other' });
    const foreign = await conversation(
      get(`/api/v1/core/conversation?requestId=${c.body.requestId}`),
    );
    expect(foreign.status).toBe(404);
    vi.mocked(requireOwnerSession).mockResolvedValue(null);
    expect(
      (await conversation(get(`/api/v1/core/conversation?requestId=${c.body.requestId}`))).status,
    ).toBe(401);
  });

  it('hides raw text past 90 days unless the request is active or held, and leaves it out of context', async () => {
    const ageDays = async (requestId: string, days: number) => {
      await db.prisma.coreRequest.update({
        where: { id: requestId },
        data: { createdAt: new Date(Date.now() - days * 86_400_000) },
      });
    };
    const a = await ask('ask-ret-a1', 'Expired question');
    await answer(a.body.requestId, 'Expired answer', '2026-09-01T20:00:00.000Z');
    await ageDays(a.body.requestId, 91);
    const h = await ask('ask-ret-h1', 'Held question', a.body.requestId);
    await answer(h.body.requestId, 'Held answer', '2026-09-02T20:00:00.000Z');
    await ageDays(h.body.requestId, 91);
    await dbIndex.placeConversationHold(db.prisma, {
      organizationId: owner.organizationId,
      requestId: h.body.requestId,
      reason: 'professional',
      placedBy: owner.ownerId,
    });
    const c = await ask('ask-ret-c1', 'New question', h.body.requestId);
    const prompt = await queuedPrompt(c.body.requestId);
    expect(prompt).toContain('Held question');
    expect(prompt).not.toContain('Expired question');
    expect(prompt).not.toContain('Expired answer');

    const page = await (
      await conversation(get(`/api/v1/core/conversation?requestId=${c.body.requestId}`))
    ).json();
    expect(page.items.map((item: { textRetained: boolean }) => item.textRetained)).toEqual([
      true,
      true,
      false,
    ]);
    expect(page.items[1]).toMatchObject({ message: 'Held question', answer: 'Held answer' });
    expect(page.items[2]).toMatchObject({
      requestId: a.body.requestId,
      status: 'completed',
      message: null,
      answer: null,
    });
    expect(JSON.stringify(page)).not.toContain('Expired');

    const expiredState = await (
      await state(get(`/api/v1/core/state?requestId=${a.body.requestId}`))
    ).json();
    expect(expiredState.status).toBe('completed');
    expect(JSON.stringify(expiredState)).not.toContain('Expired answer');

    // An active request keeps its text regardless of age.
    const d = await ask('ask-ret-d1', 'Still running');
    await ageDays(d.body.requestId, 200);
    const active = await (
      await conversation(get(`/api/v1/core/conversation?requestId=${d.body.requestId}`))
    ).json();
    expect(active.items[0]).toMatchObject({
      status: 'running',
      textRetained: true,
      message: 'Still running',
    });
  });

  it('reports settled reservations apart from spend and matches the ceiling query', async () => {
    const a = await ask('ask-spend-a1', 'What did that cost?');
    const execution = await db.prisma.coreExecution.findFirstOrThrow({
      where: { requestId: a.body.requestId },
    });
    const reserved = await dbIndex.reserveCoreSpend(db.prisma, {
      organizationId: owner.organizationId,
      requestId: a.body.requestId,
      executionId: execution.id,
      callSequence: 1,
      callClass: 'planning',
      reservationUsd: 0.042702,
      pricingVersion: 'test-price',
      limits: SPEND_LIMITS_OFF,
    });
    expect(reserved.outcome).toBe('reserved');
    await dbIndex.settleCoreSpend(db.prisma, {
      organizationId: owner.organizationId,
      executionId: execution.id,
      callSequence: 1,
      usage: {
        inputTokens: 218,
        outputTokens: 103,
        calculatedUsd: 0.001466,
        pricingVersion: 'test-price',
        source: 'provider',
      },
    });

    const read = await state(get(`/api/v1/core/state?requestId=${a.body.requestId}`));
    const body = await read.json();
    expect(body.spend.calculated).toBeCloseTo(0.001466, 9);
    expect(body.spend.countedAgainstCeiling).toBeCloseTo(0.001466, 9);
    expect(body.spend.committed).toBeCloseTo(0.042702, 9);

    const now = Date.now();
    const report = await turn(
      post({
        idempotencyKey: 'ask-spend-report',
        kind: 'report',
        from: new Date(now - 3_600_000).toISOString(),
        to: new Date(now + 3_600_000).toISOString(),
      }),
    );
    const spend = (await report.json()).result.spend;
    expect(spend.actualUsd).toBeCloseTo(0.001466, 9);
    expect(spend.settledReservationUsd).toBeCloseTo(0.042702, 9);
    expect(spend.countedAgainstCeilingUsd).toBeCloseTo(0.001466, 9);
    const month = new Date(now);
    const start = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
    const end = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
    const rows = await db.pglite.query(durableSpendSql(), [
      JSON.stringify([execution.id]),
      owner.organizationId,
      start.toISOString(),
      end.toISOString(),
    ]);
    const parsed = parseDurableSpendRow(rows.rows[0]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(spend.countedAgainstCeilingUsd).toBeCloseTo(parsed.totals.organizationMonthUsd, 9);
    }
  });

  it('finishes an ask left pending before its queue row was written', async () => {
    const message = 'Recover me';
    const pending = await dbRuntime.createCoreRequest(db.prisma, {
      organizationId: owner.organizationId,
      actorId: owner.ownerId,
      source: 'owner',
      derivedDescription: askDescription(message),
      workflowId: 'step6.readonly',
      workflowVersion: '1',
      idempotencyKey: 'ask-recover-01',
    });
    const replay = await ask('ask-recover-01', message);
    expect(replay.response.status).toBe(200);
    expect(replay.body.requestId).toBe(pending.record.id);
    expect(replay.body.status).toBe('running');
    expect(await queuedPrompt(pending.record.id)).toBe(`Owner:\n${message}`);
    const again = await ask('ask-recover-01', message);
    expect(again.body.status).toBe('running');
    expect(await db.prisma.coreExecution.count()).toBe(1);
  });

  it('logs every Core route call without request content', async () => {
    const a = await ask('ask-log-0001', 'Secret-ish question text');
    await state(get(`/api/v1/core/state?requestId=${a.body.requestId}`));
    await turn(post({ idempotencyKey: 'x', kind: 'ask' }));
    const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const timing = records.filter((record) => record.event === 'operation_timing');
    expect(timing.map((record) => [record.operation, record.outcome])).toEqual([
      ['core.turns', 'ok'],
      ['core.state', 'ok'],
      ['core.turns', 'rejected'],
    ]);
    expect(timing[0]?.routeTemplate).toBe('/api/v1/core/turns');
    expect(typeof timing[0]?.durationMs).toBe('number');
    expect(typeof timing[0]?.requestId).toBe('string');
    expect(lines.join('\n')).not.toContain('Secret-ish');
    expect(lines.join('\n')).not.toContain(a.body.requestId);
  });
});
