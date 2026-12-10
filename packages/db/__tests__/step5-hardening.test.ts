/**
 * Durable spend SQL and the operation-key ledger on in-process Postgres.
 */
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  durableSpendByModelSql,
  durableSpendSql,
  parseDurableSpendRow,
  utcMonthWindow,
  withinSpendLimits,
  createEvidenceConsequentialPort,
} from '@aicaa/rocket-core';

import { reserveCoreSpend, SPEND_LIMITS_OFF } from '../src/core/agent1-repository.js';
import { loadOperationEvidence } from '../src/core/consequential-ledger.js';
import { createDurableExecutionCoordinator } from '../src/core/consequential-port.js';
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
});
