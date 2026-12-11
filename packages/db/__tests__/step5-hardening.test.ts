/**
 * Durable spend SQL and the operation-key ledger on in-process Postgres.
 */
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

import {
  blankSignals,
  durableSpendByModelSql,
  durableSpendSql,
  LIVENESS_STALE_MS,
  parseDurableSpendRow,
  utcMonthWindow,
  withinSpendLimits,
  createEvidenceConsequentialPort,
} from '@aicaa/rocket-core';

import { gracefulResumePayload, signApproval } from '@aicaa/s2-action';
import { reserveCoreSpend, SPEND_LIMITS_OFF } from '../src/core/agent1-repository.js';
import { loadOperationEvidence } from '../src/core/consequential-ledger.js';
import { createDurableExecutionCoordinator } from '../src/core/consequential-port.js';
import { upsertExecutionLiveness } from '../src/core/execution-liveness.js';
import { createCoreExecution, createCoreRequest } from '../src/core/core-repository.js';
import {
  preserveConsequentialOutcome,
  readConsequentialOutcome,
  recordS2Event,
} from '../src/core/s2-history.js';
import { createTestDatabase } from '../src/testing.js';

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../prisma/migrations',
);
const COST_MIGRATION = '20261210230000_core_usage_cost_finite';

async function applyMigrations(client: PGlite, skip: readonly string[] = []): Promise<void> {
  const dirs = readdirSync(MIGRATIONS_DIR)
    .filter((name) => statSync(path.join(MIGRATIONS_DIR, name)).isDirectory())
    .filter((name) => !skip.includes(name))
    .sort();
  for (const dir of dirs) {
    await client.exec(readFileSync(path.join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8'));
  }
}

async function recordPrepared(
  db: Awaited<ReturnType<typeof createTestDatabase>>,
  organizationId: string,
  actionId: string,
  operationKey: string,
  mark: string,
): Promise<void> {
  await recordS2Event(db.prisma, {
    organizationId,
    actionId,
    nonce: `prep${mark}`,
    kind: 'action_prepared',
    actorRole: 'executor',
    digest: sha(`digest-${mark}`),
    bodySha256: sha('body'),
    cookieSha256: sha('cookie'),
    contentType: 'application/json',
    method: 'POST',
    approvalPayload: JSON.stringify({ operationKey }),
    decision: `pre${mark}`,
  });
}

async function recordGate(
  db: Awaited<ReturnType<typeof createTestDatabase>>,
  organizationId: string,
  actionId: string,
  operationKey: string,
  mark: string,
): Promise<void> {
  const fields = {
    bodySha256: sha('body'),
    cookieSha256: sha('cookie'),
    contentType: 'application/json',
    method: 'POST' as const,
  };
  await recordS2Event(db.prisma, {
    organizationId,
    actionId,
    nonce: `prep${mark}`,
    kind: 'action_prepared',
    actorRole: 'executor',
    digest: sha(`digest-${mark}`),
    ...fields,
    approvalPayload: JSON.stringify({ operationKey }),
    decision: `req${mark}`,
  });
  await recordS2Event(db.prisma, {
    organizationId,
    actionId,
    nonce: `gate${mark}`,
    kind: 'gate_dispatch',
    actorRole: 'gate',
    digest: sha(`gate-${mark}`),
    ...fields,
    decision: 'forward',
  });
}

async function outcomeRows(
  db: Awaited<ReturnType<typeof createTestDatabase>>,
  organizationId: string,
  actionId: string,
) {
  return db.prisma.coreActionEvent.findMany({
    where: { organizationId, actionId, kind: 'consequential_outcome' },
  });
}

async function releasedRow(
  db: Awaited<ReturnType<typeof createTestDatabase>>,
  organizationId: string,
  actionId: string,
) {
  return db.prisma.coreActionEvent.findFirst({
    where: {
      organizationId,
      actionId,
      kind: 'consequential_outcome',
      decision: 'released',
    },
  });
}

describe('durable spend SQL on Postgres', () => {
  it('sums counted usage rows and refuses a missing or malformed total', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgspend${stamp}`;
      const request = await createCoreRequest(db.prisma, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective spend',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: `spend-${stamp}`,
      });
      const first = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
        modelProvider: 'openai',
        modelId: 'gpt-6.2-sol',
      });
      const second = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 2,
        isRetry: true,
        startedAt: new Date(),
        modelProvider: 'other',
        modelId: 'gpt-6.2-sol',
      });
      const now = new Date();
      await db.prisma.coreUsageRecord.create({
        data: {
          id: `cu_a_${stamp}`,
          executionId: first.id,
          organizationId: org,
          kind: 'ai_cost_commitment',
          quantity: null,
          unit: 'usd',
          costAmount: 1.25,
          currency: 'USD',
          pricingVersion: 's1-mock',
          measurementClass: 'estimated',
          commitmentState: 'settled',
          callSequence: 1,
          callClass: 'planning',
          recordedAt: now,
        },
      });
      await db.prisma.coreUsageRecord.create({
        data: {
          id: `cu_b_${stamp}`,
          executionId: second.id,
          organizationId: org,
          kind: 'ai_cost_commitment',
          quantity: null,
          unit: 'usd',
          costAmount: 0.5,
          currency: 'USD',
          pricingVersion: 's1-mock',
          measurementClass: 'estimated',
          commitmentState: 'outstanding',
          callSequence: 1,
          callClass: 'planning',
          recordedAt: now,
        },
      });
      await db.prisma.coreUsageRecord.create({
        data: {
          id: `cu_rel_${stamp}`,
          executionId: first.id,
          organizationId: org,
          kind: 'ai_cost_commitment',
          quantity: null,
          unit: 'usd',
          costAmount: 9,
          currency: 'USD',
          pricingVersion: 's1-mock',
          measurementClass: 'estimated',
          commitmentState: 'released',
          callSequence: 2,
          callClass: 'retry',
          recordedAt: now,
        },
      });
      const month = utcMonthWindow(now);
      const totals = await db.pglite.query(durableSpendSql(), [
        JSON.stringify([first.id]),
        org,
        month.start.toISOString(),
        month.end.toISOString(),
      ]);
      const parsed = parseDurableSpendRow(totals.rows[0]);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.totals.taskUsd).toBeCloseTo(1.25);
      expect(parsed.totals.organizationMonthUsd).toBeCloseTo(1.75);
      expect(parsed.totals.globalMonthUsd).toBeCloseTo(1.75);
      expect(
        withinSpendLimits({
          ...parsed.totals,
          reservationUsd: 0.1,
          limits: { taskLimitUsd: 1.2, monthLimitUsd: 50 },
        }),
      ).toEqual({ ok: false, reason: 'task' });
      expect(parseDurableSpendRow(totals.rows[1])).toEqual({ ok: false, reason: 'malformed' });

      const grouped = await db.pglite.query(durableSpendByModelSql(), [
        month.start.toISOString(),
        month.end.toISOString(),
      ]);
      const providers = grouped.rows.map((row) => {
        const record = row as { provider?: unknown; model?: unknown };
        return `${String(record.provider)}/${String(record.model)}`;
      });
      expect(providers).toEqual(
        expect.arrayContaining(['openai/gpt-6.2-sol', 'other/gpt-6.2-sol']),
      );
      expect(new Set(providers).size).toBe(providers.length);

      await db.prisma.coreUsageRecord.create({
        data: {
          id: `cu_bad_${stamp}`,
          executionId: first.id,
          organizationId: org,
          kind: 'ai_cost_commitment',
          quantity: null,
          unit: 'usd',
          costAmount: null,
          currency: 'USD',
          pricingVersion: 's1-mock',
          measurementClass: 'unavailable',
          commitmentState: 'uncertain',
          callSequence: 3,
          callClass: 'replan',
          recordedAt: now,
        },
      });
      const refused = await reserveCoreSpend(db.prisma, {
        organizationId: org,
        requestId: request.record.id,
        executionId: first.id,
        callSequence: 4,
        callClass: 'planning',
        reservationUsd: 0.01,
        pricingVersion: 's1-mock',
        limits: SPEND_LIMITS_OFF,
        now,
      });
      expect(refused).toEqual({ outcome: 'refused', reason: 'malformed' });

      const otherOrg = `orgother${stamp}`;
      const otherRequest = await createCoreRequest(db.prisma, {
        organizationId: otherOrg,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective other',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: `other-${stamp}`,
      });
      const otherExecution = await createCoreExecution(db.prisma, {
        requestId: otherRequest.record.id,
        organizationId: otherOrg,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: now,
      });
      const otherReserve = await reserveCoreSpend(db.prisma, {
        organizationId: otherOrg,
        requestId: otherRequest.record.id,
        executionId: otherExecution.id,
        callSequence: 1,
        callClass: 'planning',
        reservationUsd: 0.2,
        pricingVersion: 's1-mock',
        limits: { taskLimitUsd: 1, monthLimitUsd: 50 },
        now,
      });
      expect(otherReserve.outcome).toBe('reserved');
    } finally {
      await db.close();
    }
  });
});

describe('consequential ledger on Postgres', () => {
  it('keys duplicate protection on the operation key and records uncertain on stop', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgop${stamp}`;
      const operationKey = sha(`op-${stamp}`);
      const otherKey = sha(`other-${stamp}`);
      const sharedDigest = sha(`digest-${stamp}`);
      const actionId = randomBytes(8).toString('hex');
      const otherId = randomBytes(8).toString('hex');
      const prepared = {
        bodySha256: sha('body'),
        cookieSha256: sha('cookie'),
        contentType: 'application/json',
        method: 'POST' as const,
      };
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: `prepare${stamp}aa`,
        kind: 'action_prepared',
        actorRole: 'executor',
        digest: sharedDigest,
        ...prepared,
        approvalPayload: JSON.stringify({ operationKey }),
        decision: `req${stamp}a`,
      });
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: `gate${stamp}aaaa`,
        kind: 'gate_dispatch',
        actorRole: 'gate',
        digest: sha(`other-digest-${stamp}`),
        ...prepared,
        decision: 'forward',
      });
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId: otherId,
        nonce: `other${stamp}aaa`,
        kind: 'action_prepared',
        actorRole: 'executor',
        digest: sharedDigest,
        ...prepared,
        approvalPayload: JSON.stringify({ operationKey: otherKey }),
        decision: `req${stamp}b`,
      });
      const loaded = await loadOperationEvidence(db.prisma, org);
      const port = createEvidenceConsequentialPort(loaded, Date.now());
      expect(port.lookup(operationKey)).toBe('dispatched');
      expect(port.lookup(sharedDigest)).toBeNull();
      expect(port.lookup(otherKey)).toBe('dispatched');
      expect(port.preserve(operationKey, 'emergency_stop')).toBe('outcome_uncertain');
      expect(
        port.evidence().some((row) => row.operationKey === operationKey && row.kind === 'released'),
      ).toBe(false);
      expect(
        await preserveConsequentialOutcome(db.prisma, {
          organizationId: org,
          actionId,
          control: 'emergency_stop',
        }),
      ).toEqual({ outcome: 'outcome_uncertain' });
      expect(await readConsequentialOutcome(db.prisma, org, actionId)).toBe('outcome_uncertain');
      expect(await readConsequentialOutcome(db.prisma, org, otherId)).toBeNull();
      const again = await loadOperationEvidence(db.prisma, org);
      expect(createEvidenceConsequentialPort(again, Date.now()).lookup(operationKey)).toBe(
        'outcome_uncertain',
      );
      expect(createEvidenceConsequentialPort(again, Date.now()).lookup(otherKey)).toBe(
        'dispatched',
      );
    } finally {
      await db.close();
    }
  });

  it('R4 stopEverything writes outcome_uncertain for gate evidence and no released row', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgstop${stamp}`;
      const operationKey = sha(`stop-${stamp}`);
      const actionId = randomBytes(8).toString('hex');
      const fields = {
        bodySha256: sha('body'),
        cookieSha256: sha('cookie'),
        contentType: 'application/json',
        method: 'POST' as const,
      };
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: `prep${stamp}aaaa`,
        kind: 'action_prepared',
        actorRole: 'executor',
        digest: sha(`digest-${stamp}`),
        ...fields,
        approvalPayload: JSON.stringify({ operationKey }),
        decision: `req${stamp}s`,
      });
      await recordS2Event(db.prisma, {
        organizationId: org,
        actionId,
        nonce: `gate${stamp}aaaa`,
        kind: 'gate_dispatch',
        actorRole: 'gate',
        digest: sha(`gate-${stamp}`),
        ...fields,
        decision: 'forward',
      });
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      await host.stopEverything(Date.now());
      expect(await readConsequentialOutcome(db.prisma, org, actionId)).toBe('outcome_uncertain');
      const released = await db.prisma.coreActionEvent.findFirst({
        where: {
          organizationId: org,
          actionId,
          kind: 'consequential_outcome',
          decision: 'released',
        },
      });
      expect(released).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('D1 stop reloads gate evidence prepared after construction', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orglate${stamp}`;
      const stopId = randomBytes(8).toString('hex');
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      await recordGate(db, org, stopId, sha(`stop-${stamp}`), `${stamp}s`);
      await host.stopEverything(Date.now());
      expect(await readConsequentialOutcome(db.prisma, org, stopId)).toBe('outcome_uncertain');
      expect(await releasedRow(db, org, stopId)).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('C1 cancel preserves only the cancelled task and leaves unrelated actions', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgc1${stamp}`;
      const heldKey = sha(`held-${stamp}`);
      const heldId = randomBytes(8).toString('hex');
      const gatedId = randomBytes(8).toString('hex');
      const preparedId = randomBytes(8).toString('hex');
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      host.submit({
        id: 'task-x',
        capability: 'C1',
        turns: [
          {
            action: null,
            signals: blankSignals(),
            holdOutstanding: true,
            usage: {
              inputTokens: 1,
              cachedInputTokens: 0,
              outputTokens: 1,
              source: 'provider',
            },
            consequential: { key: heldKey },
          },
        ],
      });
      await host.step(0);
      expect(host.task('task-x')?.status).toBe('running');
      await recordGate(db, org, heldId, heldKey, `${stamp}x`);
      await recordGate(db, org, gatedId, sha(`other-gate-${stamp}`), `${stamp}g`);
      await recordPrepared(db, org, preparedId, sha(`other-prep-${stamp}`), `${stamp}p`);
      await expect(host.cancel('task-x')).resolves.toEqual({ ok: true, status: 'cancelled' });
      expect(await readConsequentialOutcome(db.prisma, org, heldId)).toBe('outcome_uncertain');
      expect(await releasedRow(db, org, heldId)).toBeNull();
      expect(await outcomeRows(db, org, gatedId)).toEqual([]);
      expect(await outcomeRows(db, org, preparedId)).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it('C2 cancel of a missing task writes nothing', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgc2${stamp}`;
      const gatedId = randomBytes(8).toString('hex');
      const preparedId = randomBytes(8).toString('hex');
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      await recordGate(db, org, gatedId, sha(`gate-${stamp}`), `${stamp}g`);
      await recordPrepared(db, org, preparedId, sha(`prep-${stamp}`), `${stamp}p`);
      await expect(host.cancel('nope')).resolves.toEqual({ ok: false, reason: 'missing' });
      expect(await outcomeRows(db, org, gatedId)).toEqual([]);
      expect(await outcomeRows(db, org, preparedId)).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it('D2 kill and host loss preserve gate evidence loaded after construction', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const usage = {
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
        source: 'provider' as const,
      };
      const killOrg = `orgkill${stamp}`;
      const killKey = sha(`kill-${stamp}`);
      const killId = randomBytes(8).toString('hex');
      const killed = await createDurableExecutionCoordinator(db.prisma, killOrg, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      killed.submit({
        id: 'open',
        capability: 'C1',
        turns: [
          {
            action: null,
            signals: blankSignals(),
            holdOutstanding: true,
            usage,
            consequential: { key: killKey },
          },
        ],
      });
      await killed.step(0);
      expect(killed.task('open')?.status).toBe('running');
      await recordGate(db, killOrg, killId, killKey, `${stamp}k`);
      await killed.kill();
      expect(await readConsequentialOutcome(db.prisma, killOrg, killId)).toBe('outcome_uncertain');
      expect(await releasedRow(db, killOrg, killId)).toBeNull();

      const lossOrg = `orgloss${stamp}`;
      const lossKey = sha(`loss-${stamp}`);
      const lossId = randomBytes(8).toString('hex');
      const lost = await createDurableExecutionCoordinator(db.prisma, lossOrg, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      lost.submit({
        id: 'held',
        capability: 'C1',
        turns: [
          {
            action: null,
            signals: blankSignals(),
            holdOutstanding: true,
            usage,
            consequential: { key: lossKey },
          },
        ],
      });
      await lost.step(0);
      await recordGate(db, lossOrg, lossId, lossKey, `${stamp}h`);
      await lost.step(LIVENESS_STALE_MS + 1);
      expect(lost.task('held')).toMatchObject({ status: 'interrupted', stopReason: 'host_lost' });
      expect(await readConsequentialOutcome(db.prisma, lossOrg, lossId)).toBe('outcome_uncertain');
      expect(await releasedRow(db, lossOrg, lossId)).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('K1 kill preserves a gate with no in-memory holder and releases a prepared action', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgk1${stamp}`;
      const gatedId = randomBytes(8).toString('hex');
      const preparedId = randomBytes(8).toString('hex');
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      await recordGate(db, org, gatedId, sha(`gate-${stamp}`), `${stamp}g`);
      await recordPrepared(db, org, preparedId, sha(`prep-${stamp}`), `${stamp}p`);
      await host.kill();
      expect(await readConsequentialOutcome(db.prisma, org, gatedId)).toBe('outcome_uncertain');
      expect(await releasedRow(db, org, gatedId)).toBeNull();
      expect(await releasedRow(db, org, preparedId)).not.toBeNull();
      expect(await readConsequentialOutcome(db.prisma, org, preparedId)).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('H1 host loss preserves a gate with no in-memory holder and releases a prepared action', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgh1${stamp}`;
      const gatedId = randomBytes(8).toString('hex');
      const preparedId = randomBytes(8).toString('hex');
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      await host.step(0);
      await recordGate(db, org, gatedId, sha(`gate-${stamp}`), `${stamp}g`);
      await recordPrepared(db, org, preparedId, sha(`prep-${stamp}`), `${stamp}p`);
      await host.step(LIVENESS_STALE_MS + 1);
      expect(await readConsequentialOutcome(db.prisma, org, gatedId)).toBe('outcome_uncertain');
      expect(await releasedRow(db, org, gatedId)).toBeNull();
      expect(await releasedRow(db, org, preparedId)).not.toBeNull();
      expect(await readConsequentialOutcome(db.prisma, org, preparedId)).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('a step after a graceful stop does not release a later prepared action', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgstop${stamp}`;
      const laterId = randomBytes(8).toString('hex');
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
      });
      await host.step(0);
      await host.stopEverything(10);
      await recordPrepared(db, org, laterId, sha(`later-${stamp}`), `${stamp}l`);
      await host.step(LIVENESS_STALE_MS + 1);
      expect(await releasedRow(db, org, laterId)).toBeNull();
      expect(await readConsequentialOutcome(db.prisma, org, laterId)).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('clears a graceful stop only for a verified owner signature', async () => {
    const db = await createTestDatabase();
    try {
      const stamp = randomBytes(4).toString('hex');
      const org = `orgresume${stamp}`;
      const workerId = `host-${stamp}`;
      await upsertExecutionLiveness(db.prisma, {
        workerId,
        recordedAt: new Date(),
        gracefulStopAt: new Date(),
        slotCount: 1,
        busySlots: 0,
        waitingTasks: 0,
      });
      const host = await createDurableExecutionCoordinator(db.prisma, org, {
        slots: 1,
        limits: SPEND_LIMITS_OFF,
        workerId,
      });
      expect(
        host.submit({
          id: 'blocked',
          capability: 'C1',
          turns: [{ action: null, signals: blankSignals() }],
        }).ok,
      ).toBe(false);
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const payload = gracefulResumePayload(workerId, Date.now() + 60_000, 'ab'.repeat(16));
      const forged = await host.resume({
        payload,
        signature: Buffer.from('forged'),
        publicKeyPem,
        now: Date.now(),
      });
      expect(forged.ok).toBe(false);
      expect(
        host.submit({
          id: 'still-stopped',
          capability: 'C1',
          turns: [{ action: null, signals: blankSignals() }],
        }).ok,
      ).toBe(false);
      const signed = await host.resume({
        payload,
        signature: signApproval(privateKeyPem, payload),
        publicKeyPem,
        now: Date.now(),
      });
      expect(signed).toEqual({ ok: true });
      expect(
        host.submit({
          id: 'after',
          capability: 'C1',
          turns: [{ action: null, signals: blankSignals() }],
        }).ok,
      ).toBe(true);
    } finally {
      await db.close();
    }
  });
});

describe('usage cost constraint', () => {
  it('N2 fails loudly when a stored cost is negative or not finite and leaves the row', async () => {
    const client = new PGlite();
    try {
      await applyMigrations(client, [COST_MIGRATION]);
      await client.exec(`
        INSERT INTO core_usage_record (
          id, execution_id, organization_id, kind, unit, cost_amount, measurement_class
        ) VALUES (
          'cu_bad', 'ex_bad', 'org_bad', 'ai_cost_commitment', 'usd', -1, 'estimated'
        )
      `);
      const sql = readFileSync(path.join(MIGRATIONS_DIR, COST_MIGRATION, 'migration.sql'), 'utf8');
      await expect(client.exec(sql)).rejects.toThrow(/negative or not finite/);
      const still = await client.query<{ cost_amount: number }>(
        `SELECT cost_amount FROM core_usage_record WHERE id = 'cu_bad'`,
      );
      expect(still.rows[0]?.cost_amount).toBe(-1);
      const constraint = await client.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint WHERE conname = 'core_usage_record_cost_amount_finite_nonneg_check'`,
      );
      expect(constraint.rows).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it('N2 refuses a negative reservation as malformed and rejects a non-finite stored cost', async () => {
    const db = await createTestDatabase();
    try {
      const present = await db.pglite.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint WHERE conname = 'core_usage_record_cost_amount_finite_nonneg_check'`,
      );
      expect(present.rows.map((row) => row.conname)).toEqual([
        'core_usage_record_cost_amount_finite_nonneg_check',
      ]);
      await db.prisma.coreUsageRecord.create({
        data: {
          id: 'cu_null_cost',
          executionId: 'ex_null',
          organizationId: 'org_null',
          kind: 'input_tokens',
          quantity: 1,
          unit: 'token',
          costAmount: null,
          measurementClass: 'estimated',
        },
      });
      await expect(
        db.pglite.exec(`
          INSERT INTO core_usage_record (
            id, execution_id, organization_id, kind, unit, cost_amount, measurement_class
          ) VALUES (
            'cu_nan', 'ex_nan', 'org_nan', 'ai_cost_commitment', 'usd', 'NaN'::float8, 'estimated'
          )
        `),
      ).rejects.toThrow(/core_usage_record_cost_amount_finite_nonneg_check/);
      await expect(
        db.pglite.exec(`
          INSERT INTO core_usage_record (
            id, execution_id, organization_id, kind, unit, cost_amount, measurement_class
          ) VALUES (
            'cu_inf', 'ex_inf', 'org_inf', 'ai_cost_commitment', 'usd', 'Infinity'::float8, 'estimated'
          )
        `),
      ).rejects.toThrow(/core_usage_record_cost_amount_finite_nonneg_check/);

      const stamp = randomBytes(4).toString('hex');
      const org = `orgcost${stamp}`;
      const request = await createCoreRequest(db.prisma, {
        organizationId: org,
        actorId: 'owner',
        source: 'owner',
        derivedDescription: 'synthetic-ai-browse v1; objective cost',
        workflowId: 'synthetic-ai-browse',
        workflowVersion: '1',
        idempotencyKey: `cost-${stamp}`,
      });
      const execution = await createCoreExecution(db.prisma, {
        requestId: request.record.id,
        organizationId: org,
        method: 'browser-ai',
        engine: 'mock-planner',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
      });
      const base = {
        organizationId: org,
        requestId: request.record.id,
        executionId: execution.id,
        callClass: 'planning',
        pricingVersion: 's1-mock',
        limits: SPEND_LIMITS_OFF,
      };
      await expect(
        reserveCoreSpend(db.prisma, { ...base, callSequence: 1, reservationUsd: -1 }),
      ).resolves.toEqual({ outcome: 'refused', reason: 'malformed' });
      await expect(
        reserveCoreSpend(db.prisma, {
          ...base,
          callSequence: 2,
          reservationUsd: Number.NaN,
        }),
      ).resolves.toEqual({ outcome: 'refused', reason: 'unknown_price' });
      await expect(
        reserveCoreSpend(db.prisma, {
          ...base,
          callSequence: 3,
          reservationUsd: Number.POSITIVE_INFINITY,
        }),
      ).resolves.toEqual({ outcome: 'refused', reason: 'unknown_price' });
      const reserved = await reserveCoreSpend(db.prisma, {
        ...base,
        callSequence: 4,
        reservationUsd: 0,
      });
      expect(reserved.outcome).toBe('reserved');
    } finally {
      await db.close();
    }
  });

  it('a non-finite or negative cost in one org does not refuse another org', async () => {
    const client = new PGlite();
    try {
      await applyMigrations(client, [COST_MIGRATION]);
      const now = new Date();
      const month = utcMonthWindow(now);
      const at = now.toISOString();
      await client.exec(`
        INSERT INTO core_usage_record (
          id, execution_id, organization_id, kind, unit, cost_amount, measurement_class,
          commitment_state, recorded_at
        ) VALUES
          ('cu_nan', 'ex_a', 'org_a', 'ai_cost_commitment', 'usd', 'NaN'::float8, 'estimated', 'outstanding', '${at}'),
          ('cu_neg', 'ex_a2', 'org_a', 'ai_cost_commitment', 'usd', -4, 'estimated', 'settled', '${at}'),
          ('cu_ok', 'ex_b', 'org_b', 'ai_cost_commitment', 'usd', 2.5, 'estimated', 'outstanding', '${at}')
      `);
      const clean = await client.query(durableSpendSql(), [
        JSON.stringify(['ex_b']),
        'org_b',
        month.start.toISOString(),
        month.end.toISOString(),
      ]);
      const parsed = parseDurableSpendRow(clean.rows[0]);
      expect(parsed).toMatchObject({
        ok: true,
        totals: { taskUsd: 2.5, organizationMonthUsd: 2.5, globalMonthUsd: 2.5 },
      });
      const owner = await client.query(durableSpendSql(), [
        JSON.stringify(['ex_a', 'ex_a2']),
        'org_a',
        month.start.toISOString(),
        month.end.toISOString(),
      ]);
      expect(parseDurableSpendRow(owner.rows[0])).toEqual({ ok: false, reason: 'malformed' });
      await client.exec(`
        INSERT INTO core_usage_record (
          id, execution_id, organization_id, kind, unit, cost_amount, measurement_class,
          commitment_state, recorded_at
        ) VALUES
          ('cu_hi1', 'ex_hi', 'org_hi', 'ai_cost_commitment', 'usd', 1e308, 'estimated', 'outstanding', '${at}'),
          ('cu_hi2', 'ex_hi2', 'org_hi', 'ai_cost_commitment', 'usd', 1e308, 'estimated', 'outstanding', '${at}')
      `);
      const overflow = await client.query(durableSpendSql(), [
        JSON.stringify(['ex_hi', 'ex_hi2']),
        'org_hi',
        month.start.toISOString(),
        month.end.toISOString(),
      ]);
      expect(parseDurableSpendRow(overflow.rows[0])).toEqual({ ok: false, reason: 'malformed' });
    } finally {
      await client.close();
    }
  });
});
