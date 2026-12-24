// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { setRelayTransportForTests } from '@/lib/core/relay/service';
import type { RelayJobPayload } from '@/lib/core/relay/context';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';
import { setOperationalLogSinkForTests } from '@/lib/observability/log';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { GET as conversation } from '@/app/api/v1/core/conversation/route';
import { GET as state } from '@/app/api/v1/core/state/route';
import { POST as callback } from '@/app/api/v1/core/relay-callback/route';

// G1 relay end to end, local only: a mock webhook (transport) and the real callback route.
// No network. All names, keys, units and answers are synthetic.

const owner = {
  ownerId: 'owner-relay',
  organizationId: 'org_relay_synthetic',
  role: 'owner' as const,
  displayName: 'Owner',
};
const SYNTHETIC_KEY = 'synthetic-webhook-key-000000000001';
const SYNTHETIC_SECRET = 'synthetic-callback-secret-0000000000000001';
const ENV: Record<string, string> = {
  CORE_ENABLED: 'true',
  CORE_G1_UNIFIED: 'true',
  CORE_G1_RELAY: 'true',
  CORE_G1_RELAY_MODE: 'synthetic',
  CORE_G1_RELAY_ORGS: owner.organizationId,
  ROCKET_RELAY_BOTS: JSON.stringify([
    {
      id: 'research',
      label: 'Rocket Research',
      folders: ['rental-services'],
      urlEnv: 'ROCKET_RELAY_RESEARCH_URL_TEST',
      keyEnv: 'ROCKET_RELAY_RESEARCH_KEY_TEST',
    },
  ]),
  ROCKET_RELAY_RESEARCH_URL_TEST: 'https://mock.invalid/automations/webhook/synthetic-routine',
  ROCKET_RELAY_RESEARCH_KEY_TEST: SYNTHETIC_KEY,
  ROCKET_RELAY_CALLBACK_URL: 'https://rocket.invalid/api/v1/core/relay-callback',
  ROCKET_RELAY_CALLBACK_SECRET: SYNTHETIC_SECRET,
};

interface MockCall {
  url: string;
  authorization: string;
  payload: RelayJobPayload;
}

describe('G1 relay: owner -> Rocket -> Grok Bot webhook -> callback -> Rocket (local mock)', () => {
  let db: TestDatabase;
  let calls: MockCall[];
  let webhookStatus: number;
  let webhookThrows: boolean;
  let logs: string[];

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    Object.assign(process.env, ENV);
    calls = [];
    webhookStatus = 200;
    webhookThrows = false;
    logs = [];
    setOperationalLogSinkForTests((entry: unknown) => {
      logs.push(JSON.stringify(entry));
    });
    setRelayTransportForTests(async (url, init) => {
      if (webhookThrows) throw new Error('socket hang up');
      calls.push({
        url,
        authorization: init.headers.authorization ?? '',
        payload: JSON.parse(init.body) as RelayJobPayload,
      });
      return {
        status: webhookStatus,
        body: JSON.stringify({ success: true, runUuid: 'run-' + calls.length }),
      };
    });
  });

  afterEach(async () => {
    setRelayTransportForTests(null);
    setOperationalLogSinkForTests(null);
    for (const k of Object.keys(ENV)) delete process.env[k];
    delete process.env.CORE_G1_RELAY_INFLIGHT_LIMIT;
    delete process.env.CORE_CONVERSATION_V2;
    delete process.env.CORE_G1_RELAY_CHAT;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  async function ask(key: string, message: string, parentRequestId?: string) {
    const response = await turn(
      new Request('http://127.0.0.1/api/v1/core/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: key, kind: 'ask', message, parentRequestId }),
      }),
    );
    expect([200, 201]).toContain(response.status);
    return (await response.json()) as { requestId: string; status: string };
  }

  async function send(body: unknown, secret: string = SYNTHETIC_SECRET) {
    const response = await callback(
      new Request('http://127.0.0.1/api/v1/core/relay-callback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-rocket-relay-secret': secret },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: (await response.json()) as { outcome: string } };
  }

  async function readState(requestId: string) {
    const response = await state(
      new Request('http://127.0.0.1/api/v1/core/state?requestId=' + requestId),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as {
      status: string;
      result?: unknown;
      executionAvailability?: unknown;
    };
  }

  async function execution(requestId: string) {
    return db.prisma.coreExecution.findFirst({ where: { requestId } });
  }

  async function workerRows() {
    return db.prisma.$queryRawUnsafe<Array<{ task_id: string }>>(
      "SELECT task_id FROM execution_task_queue WHERE status = 'queued'",
    );
  }

  it('relays a comps ask, records the answer and carries it into the follow-up', async () => {
    const comps = await ask(
      'relay-0001',
      'Find unfurnished rental comps for a synthetic 2 bed 2 bath condo in Testville',
    );
    expect(calls).toHaveLength(1);
    const first = calls[0]!;
    expect(first.url).toBe(ENV.ROCKET_RELAY_RESEARCH_URL_TEST);
    expect(first.authorization).toBe('Bearer ' + SYNTHETIC_KEY);
    expect(first.payload).toMatchObject({
      protocol: 'rocket-relay/1',
      job_id: comps.requestId,
      correlation_id: comps.requestId + '.1',
      task: 'Find unfurnished rental comps for a synthetic 2 bed 2 bath condo in Testville',
      callback_url: ENV.ROCKET_RELAY_CALLBACK_URL,
      limits: { read_draft_only: true },
    });
    expect(first.payload.instructions).toContain('OTD-09');
    // One shared assistant: the payload names no bot.
    expect(JSON.stringify(first.payload)).not.toContain('research');
    // The worker never sees a relayed turn.
    expect(await workerRows()).toHaveLength(0);
    const ex = await execution(comps.requestId);
    expect(ex).toMatchObject({ engine: 'g1-relay', status: 'running', modelId: 'research' });
    expect((ex?.contextRefs as { relay: { runUuid: string; state: string } }).relay).toMatchObject({
      runUuid: 'run-1',
      state: 'submitted',
      submit: 'accepted',
    });
    const relayState = await readState(comps.requestId);
    expect(relayState.status).toBe('running');
    expect(relayState).not.toHaveProperty('executionAvailability');

    const cid = comps.requestId + '.1';
    expect((await send({ correlation_id: cid, event: 'started', seq: 1 })).body.outcome).toBe(
      'applied',
    );
    expect((await send({ correlation_id: cid, event: 'started', seq: 1 })).body.outcome).toBe(
      'duplicate',
    );
    expect(
      (await send({ correlation_id: cid, event: 'progress', seq: 2, message: 'Reading listings' }))
        .body.outcome,
    ).toBe('applied');
    const final = await send({
      correlation_id: cid,
      event: 'final',
      seq: 3,
      message: 'done',
      result: {
        answer:
          'Synthetic comps: 4 units at $2,800 to $3,050. https://example.test/a https://craigslist.org/x',
        limitations: ['synthetic run'],
      },
    });
    expect(final).toEqual({ status: 200, body: { outcome: 'applied' } });
    // First terminal wins.
    expect(
      (await send({ correlation_id: cid, event: 'error', seq: 4, message: 'late' })).body.outcome,
    ).toBe('ignored_terminal');

    expect((await readState(comps.requestId)).status).toBe('completed');
    expect(await execution(comps.requestId)).toMatchObject({
      status: 'completed',
      outcomeKind: 'relay_answer',
    });
    const answer = await db.prisma.coreAuditEvent.findFirst({
      where: { requestId: comps.requestId, action: 'step6_answer' },
    });
    expect(answer?.note).toContain('Synthetic comps: 4 units');
    expect(answer?.note).not.toContain('craigslist.org');
    expect(answer?.note).toContain('removed links to restricted source');

    // Follow-up: Rocket resends the earlier turn, because routine runs are stateless.
    const follow = await ask(
      'relay-0002',
      'Using those comps, suggest a rent for the Testville condo',
      comps.requestId,
    );
    expect(calls).toHaveLength(2);
    expect(calls[1]!.payload.context).toContain('Synthetic comps: 4 units');
    expect(calls[1]!.payload.context).toContain('Find unfurnished rental comps');
    await send({
      correlation_id: follow.requestId + '.1',
      event: 'final',
      seq: 1,
      result: { answer: 'Suggested synthetic rent: $2,950.' },
    });
    const page = await conversation(
      new Request('http://127.0.0.1/api/v1/core/conversation?requestId=' + follow.requestId),
    );
    const items = (await page.json()).items as Array<{
      message: string | null;
      answer: string | null;
    }>;
    expect(items[0]).toMatchObject({
      message: 'Using those comps, suggest a rent for the Testville condo',
      answer: 'Suggested synthetic rent: $2,950.',
    });
    expect(items.at(-1)?.message).toContain('Find unfurnished rental comps');

    // No secret and no owner text in audit notes or logs.
    const notes = (
      await db.prisma.coreAuditEvent.findMany({ where: { NOT: { action: 'step6_answer' } } })
    )
      .map((n) => n.note)
      .join('\n');
    for (const text of [notes, logs.join('\n')]) {
      expect(text).not.toContain(SYNTHETIC_KEY);
      expect(text).not.toContain(SYNTHETIC_SECRET);
      expect(text).not.toContain('Testville');
    }
  });

  it('keeps restricted, consequential and folder-less asks with Core', async () => {
    const restricted = await ask(
      'relay-0101',
      'Pull comps from Craigslist for the Testville condo',
    );
    const publish = await ask('relay-0102', 'Publish the Testville rental ad now');
    const sendLink = await ask('relay-0103', 'Send the signing link to the synthetic tenant');
    const general = await ask('relay-0104', 'What time is it in Tokyo?');
    expect(calls.map((c) => c.payload.task)).toEqual([]);
    const queued = (await workerRows()).map((r) => r.task_id).sort();
    expect(queued).toEqual(
      [restricted.requestId, publish.requestId, sendLink.requestId, general.requestId].sort(),
    );
    const reasons = await db.prisma.coreAuditEvent.count({ where: { action: 'relay_enqueued' } });
    expect(reasons).toBe(0);
  });

  it('approval_required closes the turn with a draft and no action', async () => {
    const t = await ask('relay-0201', 'Draft a rental ad for the synthetic Testville condo');
    await send({
      correlation_id: t.requestId + '.1',
      event: 'approval_required',
      seq: 1,
      result: { draft: 'Synthetic ad text' },
    });
    // parseCallback carries the draft from result.draft
    const answer = await db.prisma.coreAuditEvent.findFirst({
      where: { requestId: t.requestId, action: 'step6_answer' },
    });
    expect(answer?.note).toContain('needs your approval');
    expect(await execution(t.requestId)).toMatchObject({
      status: 'completed',
      outcomeKind: 'relay_approval_required',
    });
  });

  it('refuses bad secrets, malformed bodies and unknown jobs', async () => {
    const t = await ask('relay-0301', 'Find rental comps for the synthetic Testville condo');
    expect(
      (await send({ correlation_id: t.requestId + '.1', event: 'started', seq: 1 }, 'wrong'))
        .status,
    ).toBe(401);
    expect((await send({ correlation_id: 'nope', event: 'started', seq: 1 })).status).toBe(400);
    expect((await send({ correlation_id: 'cr_unknown.1', event: 'started', seq: 1 })).status).toBe(
      404,
    );
    expect(
      (await send({ correlation_id: t.requestId + '.2', event: 'final', seq: 1 })).status,
    ).toBe(404);
    expect(await execution(t.requestId)).toMatchObject({ status: 'running' });
    process.env.CORE_G1_RELAY = 'false';
    expect(
      (await send({ correlation_id: t.requestId + '.1', event: 'started', seq: 1 })).status,
    ).toBe(404);
  });

  it('webhook refusal fails the turn once; unknown result is not resent; in-flight cap falls back', async () => {
    webhookStatus = 401;
    const refused = await ask('relay-0401', 'Find rental comps for the synthetic Testville condo');
    expect(calls).toHaveLength(1);
    expect((await readState(refused.requestId)).status).toBe('failed');
    expect(await execution(refused.requestId)).toMatchObject({ errorClass: 'relay_failed' });

    webhookStatus = 200;
    webhookThrows = true;
    const unknown = await ask('relay-0402', 'Find rental comps for a synthetic Testville loft');
    expect(calls).toHaveLength(1);
    expect(await execution(unknown.requestId)).toMatchObject({ status: 'running' });
    // Replaying the same idempotency key does not post again.
    await ask('relay-0402', 'Find rental comps for a synthetic Testville loft');
    expect(calls).toHaveLength(1);

    webhookThrows = false;
    process.env.CORE_G1_RELAY_INFLIGHT_LIMIT = '2';
    await ask('relay-0403', 'Find rental comps for a synthetic Testville townhouse');
    expect(calls).toHaveLength(2);
    const over = await ask('relay-0404', 'Find rental comps for a synthetic Testville studio');
    expect(calls).toHaveLength(2);
    expect((await workerRows()).map((r) => r.task_id)).toEqual([over.requestId]);
  });

  it('times out a job with no start within 3 minutes when the owner next looks', async () => {
    const t = await ask('relay-0501', 'Find rental comps for the synthetic Testville condo');
    const ex = await execution(t.requestId);
    const refs = ex?.contextRefs as { relay: { submittedAtMs: number } };
    refs.relay.submittedAtMs -= 181_000;
    await db.prisma.coreExecution.update({
      where: { id: ex!.id },
      data: { contextRefs: refs as never },
    });
    expect((await readState(t.requestId)).status).toBe('failed');
    expect(await execution(t.requestId)).toMatchObject({ errorClass: 'relay_timeout' });
    // A late final is ignored.
    expect(
      (
        await send({
          correlation_id: t.requestId + '.1',
          event: 'final',
          seq: 1,
          result: { answer: 'late' },
        })
      ).body.outcome,
    ).toBe('ignored_terminal');
  });

  it('with CORE_G1_RELAY off nothing is relayed', async () => {
    process.env.CORE_G1_RELAY = 'false';
    const t = await ask('relay-0601', 'Find rental comps for the synthetic Testville condo');
    expect(calls).toHaveLength(0);
    expect((await workerRows()).map((r) => r.task_id)).toEqual([t.requestId]);
  });

  it('Conversation v2 keeps ordinary chat off the relay unless CORE_G1_RELAY_CHAT restores it', async () => {
    process.env.CORE_CONVERSATION_V2 = 'true';
    const unified = await ask('relay-0701', 'Find rental comps for the synthetic Testville condo');
    expect(calls).toHaveLength(0);
    expect((await workerRows()).map((r) => r.task_id)).toEqual([unified.requestId]);

    process.env.CORE_G1_RELAY_CHAT = 'true';
    await ask('relay-0702', 'Find rental comps for a synthetic Testville loft');
    expect(calls).toHaveLength(1);
  });
});
