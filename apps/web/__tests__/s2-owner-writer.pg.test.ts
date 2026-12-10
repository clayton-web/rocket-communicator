// @vitest-environment node
/**
 * Production writer for the durable owner gate.
 * Skipped unless AICAA_PG_CONCURRENCY_URL names a loopback server with migrations applied.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  closeCancelledRun,
  consumeS2Ticket,
  createCoreExecution,
  createCoreRequest,
  createPrismaClient,
  preserveConsequentialOutcome,
  readConsequentialOutcome,
  recordConsequentialOutcome,
  recordS2Event,
  type DbClient,
} from '@aicaa/db';
import * as dbIndex from '@aicaa/db';
import { actionDigestFromHashes } from '../../../packages/s2-action/src/binding.js';
import { approvalPayload } from '../../../packages/s2-action/src/owner-crypto.js';
import { normalizeLowS } from '../../../packages/s2-action/src/owner-signature.js';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { decideDeliveredOwnerApproval, setOwnerGateTestPublicKey } from '@/lib/core/s2-owner-gate';
import { confirmPreparedOwnerDigest, prepareS2OwnerActionAtClock } from '@/lib/core/s2-owner-store';
import {
  intendedOperationKey,
  writePreparedOwnerAction,
  type WritePreparedOwnerActionInput,
} from '@/lib/core/s2-owner-writer';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';

const RAW_URL = process.env.AICAA_PG_CONCURRENCY_URL;
const ACTION_URL = 'https://10.88.1.1:8443/submit';

function assertLoopback(raw: string): string {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error(`AICAA_PG_CONCURRENCY_URL must be loopback, got ${url.hostname}.`);
  }
  return raw;
}

function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

describe.skipIf(!RAW_URL)('production owner writer on PostgreSQL', () => {
  let url = '';
  const clients: DbClient[] = [];
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

  beforeAll(() => {
    url = assertLoopback(RAW_URL ?? '');
    process.env.S2_TEST_CLOCK = '1';
    setCoreIndexForTests(dbIndex);
    setOwnerGateTestPublicKey(pair.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  });

  afterAll(async () => {
    delete process.env.S2_TEST_CLOCK;
    setOwnerGateTestPublicKey(null);
    setCoreIndexForTests(null);
    clearDbTestRuntime();
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  function client(): DbClient {
    const created = createPrismaClient(url);
    clients.push(created);
    return created;
  }

  function stamp(): string {
    return randomBytes(8).toString('hex');
  }

  function request(tag: string, body: string, slotId?: string): WritePreparedOwnerActionInput {
    return {
      organizationId: `org${tag}`.slice(0, 32),
      requestId: `cr${tag}${body}`.replace(/[^a-z0-9]/g, '').slice(0, 40),
      method: 'POST',
      url: ACTION_URL,
      bodySha256: sha(body),
      contentType: 'application/x-www-form-urlencoded',
      cookieSha256: sha('cookie'),
      cost: '0',
      ...(slotId ? { slotId } : {}),
    };
  }

  async function signCopy(copy: {
    actionId: string;
    digest: string;
    expiresAtEpochMs: number;
    cost: string;
    nonce: string;
  }) {
    const payload = approvalPayload({
      id: copy.actionId,
      digest: copy.digest,
      expiresAt: copy.expiresAtEpochMs,
      cost: copy.cost,
      approvalNonce: copy.nonce,
    });
    const signature = normalizeLowS(sign(null, Buffer.from(payload), pair.privateKey)).toString(
      'base64',
    );
    return { payload, signature };
  }

  it('writes one prepared row per request and ignores a caller clock', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const input = request(tag, 'body-a', 'slot-a');
    const past = new Date('2000-01-01T00:00:00.000Z');
    const first = await writePreparedOwnerAction(db, {
      ...input,
      recordedAt: past,
    } as WritePreparedOwnerActionInput);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.created).toBe(true);
    expect(first.copy.digest).toBe(
      actionDigestFromHashes({
        method: input.method,
        url: input.url,
        host: '10.88.1.1:8443',
        bodySha256: input.bodySha256,
        contentType: input.contentType,
        cookieSha256: input.cookieSha256,
      }),
    );
    const again = await writePreparedOwnerAction(db, input);
    expect(again).toMatchObject({
      ok: true,
      created: false,
      copy: { actionId: first.copy.actionId },
    });
    const rows = await db.coreActionEvent.findMany({
      where: {
        organizationId: input.organizationId,
        kind: 'action_prepared',
        decision: input.requestId,
      },
    });
    expect(rows).toHaveLength(1);
    expect(Date.now() - rows[0]!.recordedAt.getTime()).toBeLessThan(15_000);
    expect(rows[0]!.recordedAt.getUTCFullYear()).toBeGreaterThan(2000);
    const approval = await db.coreApproval.create({
      data: {
        id: `cap${tag}`.slice(0, 64),
        organizationId: input.organizationId,
        requestId: input.requestId,
        executionId: `ex${tag}`.slice(0, 64),
        stepIndex: 0,
        actorId: 'owner1',
        actionHash: 'a'.repeat(64),
        permissionsHash: 'b'.repeat(64),
        actionType: 'submit',
        targetOrigin: 'https://10.88.1.1:8443',
        targetPath: '/submit',
        payloadHash: 'c'.repeat(64),
        summary: 'submit',
        decision: 'pending',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const signed = await signCopy(first.copy);
    const accepted = await decideDeliveredOwnerApproval(
      {
        organizationId: input.organizationId,
        s2ActionId: first.copy.actionId,
        payload: signed.payload,
        signatureBase64: signed.signature,
        now: Date.now(),
        approvalId: approval.id,
        actionHash: approval.actionHash,
      },
      db,
    );
    expect(accepted).toEqual({ ok: true });
  });

  it('lets one of two concurrent prepares insert the row', async () => {
    const db = client();
    const other = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const input = { ...request(tag, 'race'), organizationId: `org${tag}` };
    const [left, right] = await Promise.all([
      writePreparedOwnerAction(db, input),
      writePreparedOwnerAction(other, input),
    ]);
    expect([left.ok, right.ok]).toEqual([true, true]);
    const created = [left, right].filter((result) => result.ok && result.created);
    expect(created).toHaveLength(1);
    expect(
      await db.coreActionEvent.count({
        where: { organizationId: input.organizationId, kind: 'action_prepared' },
      }),
    ).toBe(1);
  });

  it('refuses another slot or a resubmission while the operation is unresolved or uncertain', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const org = `org${tag}`;
    const firstInput = { ...request(tag, 'one'), organizationId: org, slotId: 'slot-a' };
    const first = await writePreparedOwnerAction(db, firstInput);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const otherSlot = await writePreparedOwnerAction(db, {
      ...request(`${tag}b`, 'two'),
      organizationId: org,
      slotId: 'slot-b',
    });
    expect(otherSlot).toEqual({ ok: false, reason: 'operation-unresolved' });
    const manual = await writePreparedOwnerAction(db, {
      ...request(`${tag}c`, 'three'),
      organizationId: org,
    });
    expect(manual).toEqual({ ok: false, reason: 'operation-unresolved' });
    expect(
      await db.coreActionEvent.count({
        where: { organizationId: org, kind: 'action_prepared' },
      }),
    ).toBe(1);

    await recordConsequentialOutcome(db, {
      organizationId: org,
      actionId: first.copy.actionId,
      outcome: 'outcome_uncertain',
      digest: first.copy.digest,
    });
    const afterUncertain = await writePreparedOwnerAction(db, {
      ...request(`${tag}d`, 'four'),
      organizationId: org,
      slotId: 'slot-b',
    });
    expect(afterUncertain).toEqual({ ok: false, reason: 'operation-unresolved' });
    await expect(
      recordConsequentialOutcome(db, {
        organizationId: org,
        actionId: first.copy.actionId,
        outcome: 'dispatched',
        digest: first.copy.digest,
      }),
    ).rejects.toThrow(/cannot change/);
    expect(await readConsequentialOutcome(db, org, first.copy.actionId)).toBe('outcome_uncertain');

    await recordS2Event(db, {
      organizationId: org,
      actionId: first.copy.actionId,
      nonce: `verify${first.copy.actionId}`,
      kind: 'verification',
      actorRole: 'verifier',
      decision: 'matched',
      digest: first.copy.digest,
    });
    await recordConsequentialOutcome(db, {
      organizationId: org,
      actionId: first.copy.actionId,
      outcome: 'completed_verified',
      digest: first.copy.digest,
    });
    const reconciled = await writePreparedOwnerAction(db, {
      ...request(`${tag}e`, 'five'),
      organizationId: org,
      slotId: 'slot-a',
    });
    expect(reconciled.ok).toBe(true);
    if (!reconciled.ok) return;
    expect(reconciled.copy.actionId).not.toBe(first.copy.actionId);
    expect(reconciled.copy.digest).not.toBe(first.copy.digest);
    expect(
      await db.coreActionEvent.count({
        where: { organizationId: org, actionId: first.copy.actionId, kind: 'action_prepared' },
      }),
    ).toBe(1);
  });

  it('keeps dispatched, verified, and uncertain outcomes through cancel, emergency stop, and revocation', async () => {
    const db = client();
    installDbTestRuntime(db);
    const controls = ['cancel', 'emergency_stop', 'revocation'] as const;
    const outcomes = ['dispatched', 'completed_verified', 'outcome_uncertain'] as const;
    for (const [index, outcome] of outcomes.entries()) {
      const tag = `${stamp()}${index}`;
      const org = `org${tag}`;
      const written = await writePreparedOwnerAction(db, {
        ...request(tag, outcome),
        organizationId: org,
      });
      expect(written.ok).toBe(true);
      if (!written.ok) return;
      if (outcome === 'completed_verified') {
        await recordS2Event(db, {
          organizationId: org,
          actionId: written.copy.actionId,
          nonce: `verify${written.copy.actionId}`,
          kind: 'verification',
          actorRole: 'verifier',
          decision: 'matched',
          digest: written.copy.digest,
        });
      }
      await recordConsequentialOutcome(db, {
        organizationId: org,
        actionId: written.copy.actionId,
        outcome,
        digest: written.copy.digest,
      });
      const preserved = await preserveConsequentialOutcome(db, {
        organizationId: org,
        actionId: written.copy.actionId,
        control: controls[index]!,
      });
      expect(preserved.outcome).toBe(outcome);
      expect(await readConsequentialOutcome(db, org, written.copy.actionId)).toBe(outcome);
      const decisions = await db.coreActionEvent.findMany({
        where: {
          organizationId: org,
          actionId: written.copy.actionId,
          kind: 'consequential_outcome',
        },
        orderBy: { seq: 'asc' },
      });
      expect(decisions.map((row) => row.decision)).toEqual([outcome]);
      const retry = await writePreparedOwnerAction(db, {
        ...request(`${tag}z`, `${outcome}-again`),
        organizationId: org,
      });
      if (outcome === 'completed_verified') {
        expect(retry.ok).toBe(true);
      } else {
        expect(retry).toEqual({ ok: false, reason: 'operation-unresolved' });
      }
    }
  });

  it('lets cancel before dispatch release the operation, and keeps a dispatched outcomeKind', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const org = `org${tag}`;
    const open = await writePreparedOwnerAction(db, {
      ...request(tag, 'open'),
      organizationId: org,
    });
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    expect(
      await preserveConsequentialOutcome(db, {
        organizationId: org,
        actionId: open.copy.actionId,
        control: 'cancel',
      }),
    ).toEqual({ outcome: null });
    const retried = await writePreparedOwnerAction(db, {
      ...request(`${tag}n`, 'next'),
      organizationId: org,
      slotId: 'slot-b',
    });
    expect(retried.ok).toBe(true);

    const created = await createCoreRequest(db, {
      organizationId: org,
      actorId: 'owner1',
      source: 'owner',
      derivedDescription: 'consequential prepare',
      workflowId: 'synthetic-ai-browse',
      workflowVersion: '1',
      idempotencyKey: `idem${tag}`,
    });
    await createCoreExecution(db, {
      requestId: created.record.id,
      organizationId: org,
      method: 'browser-ai',
      engine: 's2-gate',
      status: 'running',
      attempt: 1,
      isRetry: false,
      startedAt: new Date(),
    });
    const dispatched = await writePreparedOwnerAction(db, {
      ...request(`${tag}d`, 'sent'),
      organizationId: org,
      requestId: created.record.id,
      url: 'https://10.88.1.1:8443/other',
    });
    expect(dispatched.ok).toBe(true);
    if (!dispatched.ok) return;
    await recordConsequentialOutcome(db, {
      organizationId: org,
      actionId: dispatched.copy.actionId,
      outcome: 'dispatched',
      digest: dispatched.copy.digest,
    });
    await closeCancelledRun(db, {
      organizationId: org,
      requestId: created.record.id,
      now: new Date(),
    });
    expect(await readConsequentialOutcome(db, org, dispatched.copy.actionId)).toBe('dispatched');
    const execution = await db.coreExecution.findFirst({
      where: { organizationId: org, requestId: created.record.id },
    });
    expect(execution?.outcomeKind).toBe('dispatched');
    expect(execution?.errorClass).toBeNull();
  });

  it('rejects an expired ticket in the insert statement and accepts one still inside the window', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const org = `org${tag}`;
    const common = {
      organizationId: org,
      method: 'POST' as const,
      url: ACTION_URL,
      host: '10.88.1.1:8443',
      bodySha256: sha('aged'),
      contentType: 'application/x-www-form-urlencoded',
      cookieSha256: sha('cookie'),
      cost: '0',
      operationKey: intendedOperationKey('POST', ACTION_URL),
    };
    const expiredCopy = await prepareS2OwnerActionAtClock(
      db,
      {
        ...common,
        requestId: `cr${tag}e`,
        actionId: stamp(),
        nonce: sha(`exp-${tag}`),
      },
      new Date(Date.now() - 130_000),
    );
    const expiredBody = await signCopy(expiredCopy);
    const expired = await confirmPreparedOwnerDigest(db, {
      organizationId: org,
      actionId: expiredCopy.actionId,
      nonce: expiredCopy.nonce,
      digest: expiredCopy.digest,
      cost: expiredCopy.cost,
      expiresAt: expiredCopy.expiresAtEpochMs,
      payload: expiredBody.payload,
      signatureBase64: expiredBody.signature,
      publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      expectedRequestId: expiredCopy.requestId,
    });
    expect(expired).toEqual({ ok: false, reason: 'expired' });
    expect(
      await db.coreActionEvent.count({
        where: { organizationId: org, actionId: expiredCopy.actionId, kind: 'approval' },
      }),
    ).toBe(0);

    const liveCopy = await prepareS2OwnerActionAtClock(
      db,
      {
        ...common,
        requestId: `cr${tag}l`,
        actionId: stamp(),
        nonce: sha(`live-${tag}`),
      },
      new Date(Date.now() - 30_000),
    );
    const liveBody = await signCopy(liveCopy);
    const live = await confirmPreparedOwnerDigest(db, {
      organizationId: org,
      actionId: liveCopy.actionId,
      nonce: liveCopy.nonce,
      digest: liveCopy.digest,
      cost: liveCopy.cost,
      expiresAt: liveCopy.expiresAtEpochMs,
      payload: liveBody.payload,
      signatureBase64: liveBody.signature,
      publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      expectedRequestId: liveCopy.requestId,
    });
    expect(live).toEqual({ ok: true });
  });

  it('keeps blocking after gate evidence, and only an unapproved prepare ages out', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const org = `org${tag}`;
    const operationKey = intendedOperationKey('POST', ACTION_URL);
    const aged = await prepareS2OwnerActionAtClock(
      db,
      {
        organizationId: org,
        requestId: `cr${tag}a`,
        actionId: stamp(),
        nonce: sha(`aged-${tag}`),
        method: 'POST',
        url: ACTION_URL,
        host: '10.88.1.1:8443',
        bodySha256: sha('aged-body'),
        contentType: 'application/x-www-form-urlencoded',
        cookieSha256: sha('cookie'),
        cost: '0',
        operationKey,
      },
      new Date(Date.now() - 130_000),
    );
    const quiet = await writePreparedOwnerAction(db, {
      ...request(`${tag}q`, 'quiet'),
      organizationId: org,
    });
    expect(quiet.ok).toBe(true);

    const evidenced = await prepareS2OwnerActionAtClock(
      db,
      {
        organizationId: org,
        requestId: `cr${tag}g`,
        actionId: stamp(),
        nonce: sha(`gate-${tag}`),
        method: 'POST',
        url: 'https://10.88.1.1:8443/other',
        host: '10.88.1.1:8443',
        bodySha256: sha('gate-body'),
        contentType: 'application/x-www-form-urlencoded',
        cookieSha256: sha('cookie'),
        cost: '0',
        operationKey: intendedOperationKey('GET', 'https://10.88.1.1:8443/other'),
      },
      new Date(Date.now() - 130_000),
    );
    await recordS2Event(db, {
      organizationId: org,
      actionId: evidenced.actionId,
      nonce: `gate${evidenced.actionId}`,
      kind: 'gate_dispatch',
      actorRole: 'gate',
      digest: evidenced.digest,
      bodySha256: evidenced.bodySha256,
      cookieSha256: evidenced.cookieSha256,
      contentType: evidenced.contentType,
      method: evidenced.method,
      decision: 'forward',
    });
    await recordS2Event(db, {
      organizationId: org,
      actionId: evidenced.actionId,
      nonce: `used${evidenced.actionId}aa`,
      kind: 'ticket_consumed',
      actorRole: 'gate',
      digest: evidenced.digest,
      decision: 'consumed',
    });
    const duplicate = await writePreparedOwnerAction(db, {
      ...request(`${tag}d`, 'dup'),
      organizationId: org,
      url: 'https://10.88.1.1:8443/other/',
      method: 'GET',
    });
    expect(duplicate).toEqual({ ok: false, reason: 'operation-unresolved' });
    expect(aged.actionId).not.toBe(evidenced.actionId);
  });

  it('records outcome_uncertain when cancel follows gate evidence and refuses a released ticket', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const org = `org${tag}`;
    const sent = await writePreparedOwnerAction(db, {
      ...request(tag, 'sent'),
      organizationId: org,
    });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    await recordS2Event(db, {
      organizationId: org,
      actionId: sent.copy.actionId,
      nonce: `gate${sent.copy.actionId}`,
      kind: 'gate_dispatch',
      actorRole: 'gate',
      digest: sent.copy.digest,
      bodySha256: sent.copy.bodySha256,
      cookieSha256: sent.copy.cookieSha256,
      contentType: sent.copy.contentType,
      method: sent.copy.method,
      decision: 'forward',
    });
    expect(
      await preserveConsequentialOutcome(db, {
        organizationId: org,
        actionId: sent.copy.actionId,
        control: 'cancel',
      }),
    ).toEqual({ outcome: 'outcome_uncertain' });
    await expect(
      recordConsequentialOutcome(db, {
        organizationId: org,
        actionId: sent.copy.actionId,
        outcome: 'dispatched',
        digest: sent.copy.digest,
      }),
    ).rejects.toThrow(/cannot change/);
    const again = await writePreparedOwnerAction(db, {
      ...request(`${tag}z`, 'again'),
      organizationId: org,
    });
    expect(again).toEqual({ ok: false, reason: 'operation-unresolved' });

    const open = await writePreparedOwnerAction(db, {
      ...request(`${tag}r`, 'release'),
      organizationId: org,
      url: 'https://10.88.1.1:8443/release',
    });
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    await preserveConsequentialOutcome(db, {
      organizationId: org,
      actionId: open.copy.actionId,
      control: 'emergency_stop',
    });
    await expect(
      consumeS2Ticket(db, {
        organizationId: org,
        actionId: open.copy.actionId,
        nonce: `consume${tag}aaaa`,
        digest: open.copy.digest,
        bodySha256: open.copy.bodySha256,
        cookieSha256: open.copy.cookieSha256,
        contentType: open.copy.contentType,
        method: open.copy.method,
      }),
    ).rejects.toThrow(/released/);
    await expect(
      recordConsequentialOutcome(db, {
        organizationId: org,
        actionId: open.copy.actionId,
        outcome: 'completed_verified',
        digest: open.copy.digest,
      }),
    ).rejects.toThrow(/matched verification/);
  });

  it('does not store a caller clock in production when the test flag is unset', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const previousNodeEnv = process.env.NODE_ENV;
    const previousFlag = process.env.S2_TEST_CLOCK;
    process.env.NODE_ENV = 'production';
    delete process.env.S2_TEST_CLOCK;
    const past = new Date('2001-01-01T00:00:00.000Z');
    try {
      await expect(
        prepareS2OwnerActionAtClock(
          db,
          {
            organizationId: `org${tag}`,
            requestId: `cr${tag}p`,
            actionId: stamp(),
            nonce: sha(`prod-${tag}`),
            method: 'POST',
            url: ACTION_URL,
            host: '10.88.1.1:8443',
            bodySha256: sha('prod-body'),
            contentType: 'application/x-www-form-urlencoded',
            cookieSha256: sha('cookie'),
            cost: '0',
            operationKey: intendedOperationKey('POST', ACTION_URL),
          },
          past,
        ),
      ).rejects.toThrow(/database clock/);
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
      if (previousFlag === undefined) delete process.env.S2_TEST_CLOCK;
      else process.env.S2_TEST_CLOCK = previousFlag;
    }
    const stored = await db.coreActionEvent.findMany({
      where: { organizationId: `org${tag}` },
    });
    expect(stored.some((row) => row.recordedAt.getUTCFullYear() === 2001)).toBe(false);
  });

  it('lets a later prepare through after an approval is cancelled before the gate', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const org = `org${tag}`;
    const first = await writePreparedOwnerAction(db, {
      ...request(tag, 'approved'),
      organizationId: org,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const der = pair.publicKey.export({ type: 'spki', format: 'der' });
    const signerSpki = Buffer.from(der).toString('base64');
    const signed = await signCopy(first.copy);
    await recordS2Event(db, {
      organizationId: org,
      actionId: first.copy.actionId,
      nonce: first.copy.nonce,
      kind: 'approval',
      actorRole: 'authorizer',
      digest: first.copy.digest,
      approvalPayload: signed.payload,
      signature: signed.signature,
      signerSpki,
      signerKeyId: createHash('sha256').update(Buffer.from(der)).digest('hex'),
      enrolledSignerSpki: signerSpki,
      decision: 'approved',
      approvalTime: first.copy.expiresAtEpochMs,
    });
    expect(
      await preserveConsequentialOutcome(db, {
        organizationId: org,
        actionId: first.copy.actionId,
        control: 'cancel',
      }),
    ).toEqual({ outcome: null });
    const next = await writePreparedOwnerAction(db, {
      ...request(`${tag}n`, 'after-cancel'),
      organizationId: org,
    });
    expect(next.ok).toBe(true);
  });
});
