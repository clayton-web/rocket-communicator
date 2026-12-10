// @vitest-environment node
/**
 * Durable S2 owner gate on loopback PostgreSQL.
 * Skipped unless AICAA_PG_CONCURRENCY_URL names a loopback server with migrations applied.
 * Nothing here talks to a hosted database.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPrismaClient, type DbClient } from '@aicaa/db';
import * as dbIndex from '@aicaa/db';
import { actionDigestFromHashes } from '../../../packages/s2-action/src/binding.js';
import { approvalPayload } from '../../../packages/s2-action/src/owner-crypto.js';
import { normalizeLowS } from '../../../packages/s2-action/src/owner-signature.js';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { decideDeliveredOwnerApproval, setOwnerGateTestPublicKey } from '@/lib/core/s2-owner-gate';
import { prepareS2OwnerAction, prepareS2OwnerActionAtClock } from '@/lib/core/s2-owner-store';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';

const RAW_URL = process.env.AICAA_PG_CONCURRENCY_URL;

const VECTOR = {
  method: 'POST',
  url: 'https://10.88.1.1:8443/submit',
  host: '10.88.1.1:8443',
  bodySha256: '8575c7bfc1f181354887fe1ae7d3e3675bf73b249ff8fc92cf9c0317cf4703ad',
  contentType: 'application/x-www-form-urlencoded',
  cookieSha256: 'c9dd64414b1f0e1286190eedab1e976de363b2b6d6d435f84ea20c510248bdb7',
  digest: '9371100dbe14d2e23e9cdbe45df505a5a424697a16bef823b82f782d56bbe4a4',
} as const;

function assertLoopback(raw: string): string {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error(`AICAA_PG_CONCURRENCY_URL must be loopback, got ${url.hostname}.`);
  }
  return raw;
}

function keyPair() {
  return generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
}

function publicPem(pair: ReturnType<typeof keyPair>): string {
  return pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
}

describe.skipIf(!RAW_URL)('durable owner approval on PostgreSQL', () => {
  let url = '';
  const clients: DbClient[] = [];
  const pair = keyPair();

  beforeAll(() => {
    url = assertLoopback(RAW_URL ?? '');
    process.env.S2_TEST_CLOCK = '1';
    setCoreIndexForTests(dbIndex);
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

  async function prepared(db: DbClient, tag: string, recordedAt?: Date) {
    const organizationId = `org${tag}`;
    const requestId = `cr${tag}${tag}`.slice(0, 35);
    const actionId = tag;
    const nonce = `${tag}${tag}${tag}${tag}`;
    const input = {
      organizationId,
      requestId,
      actionId,
      nonce,
      method: VECTOR.method,
      url: VECTOR.url,
      host: VECTOR.host,
      bodySha256: VECTOR.bodySha256,
      contentType: VECTOR.contentType,
      cookieSha256: VECTOR.cookieSha256,
      cost: '0',
      operationKey: createHash('sha256').update(`op-${tag}`, 'utf8').digest('hex'),
    };
    const copy = recordedAt
      ? await prepareS2OwnerActionAtClock(db, input, recordedAt)
      : await prepareS2OwnerAction(db, input);
    return { copy, organizationId, actionId, requestId };
  }

  async function bindApproval(db: DbClient, organizationId: string, requestId: string, mark = '') {
    const approvalId = `cap${mark}${requestId}`.slice(0, 64);
    const actionHash = 'a'.repeat(64);
    await db.coreApproval.create({
      data: {
        id: approvalId,
        organizationId,
        requestId,
        executionId: `ex${approvalId}`.slice(0, 64),
        stepIndex: 0,
        actorId: 'owner1',
        actionHash,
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
    return { approvalId, actionHash };
  }

  function signed(copy: {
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

  it('verifies a fresh client against the prepared row and the test key', async () => {
    expect(actionDigestFromHashes(VECTOR)).toBe(VECTOR.digest);
    const writer = client();
    const reader = client();
    installDbTestRuntime(writer);
    const tag = stamp();
    const { copy, organizationId, actionId, requestId } = await prepared(writer, tag);
    const approval = await bindApproval(writer, organizationId, requestId);
    expect(copy.digest).toBe(VECTOR.digest);
    expect(copy.actionId).toBe(actionId);
    expect(copy.url).toBe(VECTOR.url);
    expect(copy.host).toBe(VECTOR.host);
    expect(copy.expiresAtEpochMs).toBeGreaterThan(Date.now());
    expect(copy.nonce).toHaveLength(64);
    const stored = await reader.coreActionEvent.findFirst({
      where: { organizationId, actionId, kind: 'action_prepared' },
    });
    expect(stored?.nonceSha256).toBe(createHash('sha256').update(copy.nonce, 'utf8').digest('hex'));
    expect(stored?.nonceSha256).not.toBe(copy.nonce);
    expect(stored?.digest).toBe(VECTOR.digest);

    const unsignedNow = Date.now();
    const premature = await decideDeliveredOwnerApproval(
      {
        organizationId,
        s2ActionId: copy.actionId,
        payload: approvalPayload({
          id: copy.actionId,
          digest: copy.digest,
          expiresAt: copy.expiresAtEpochMs,
          cost: copy.cost,
          approvalNonce: copy.nonce,
        }),
        signatureBase64: signed(copy).signature,
        now: unsignedNow,
        approvalId: approval.approvalId,
        actionHash: approval.actionHash,
      },
      reader,
    );
    expect(premature).toEqual({ ok: false, reason: 'wrong-key' });
    expect(
      await reader.coreActionEvent.count({
        where: { organizationId, actionId, kind: 'approval' },
      }),
    ).toBe(0);

    setOwnerGateTestPublicKey(publicPem(pair));
    installDbTestRuntime(reader);
    const body = signed(copy);
    const now = Date.now();
    const accepted = await decideDeliveredOwnerApproval({
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now,
      approvalId: approval.approvalId,
      actionHash: approval.actionHash,
    });
    expect(accepted).toEqual({ ok: true });
    const replay = await decideDeliveredOwnerApproval({
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now,
      approvalId: approval.approvalId,
      actionHash: approval.actionHash,
    });
    expect(replay).toEqual({ ok: false, reason: 'replay' });

    setOwnerGateTestPublicKey(null);
    const wrongKey = await decideDeliveredOwnerApproval({
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now,
      approvalId: approval.approvalId,
      actionHash: approval.actionHash,
    });
    expect(wrongKey).toEqual({ ok: false, reason: 'wrong-key' });
    const approvals = await reader.coreActionEvent.count({
      where: { organizationId, actionId: copy.actionId, kind: 'approval' },
    });
    expect(approvals).toBe(1);
  });

  it('lets one of two concurrent confirms succeed', async () => {
    const left = client();
    const right = client();
    installDbTestRuntime(left);
    const tag = stamp();
    const { copy, organizationId, requestId } = await prepared(left, tag);
    const approval = await bindApproval(left, organizationId, requestId);
    setOwnerGateTestPublicKey(publicPem(pair));
    const body = signed(copy);
    const input = {
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now: Date.now(),
      approvalId: approval.approvalId,
      actionHash: approval.actionHash,
    };
    const [first, second] = await Promise.all([
      decideDeliveredOwnerApproval(input, left),
      decideDeliveredOwnerApproval(input, right),
    ]);
    const reasons = [first, second].map((result) => (result.ok ? 'ok' : result.reason)).sort();
    expect(reasons).toEqual(['ok', 'replay']);
    const approvals = await left.coreActionEvent.count({
      where: { organizationId: input.organizationId, actionId: copy.actionId, kind: 'approval' },
    });
    expect(approvals).toBe(1);
  });

  it('rejects another organization, an expired row, a wrong nonce, and a tampered digest', async () => {
    const db = client();
    installDbTestRuntime(db);
    const tag = stamp();
    const { copy, organizationId, requestId, actionId } = await prepared(db, tag);
    const approval = await bindApproval(db, organizationId, requestId);
    setOwnerGateTestPublicKey(publicPem(pair));
    const otherOrg = `orgx${tag}`.slice(0, 32);
    const otherApproval = await bindApproval(db, otherOrg, requestId, 'x');
    const body = signed(copy);
    const crossOrg = await decideDeliveredOwnerApproval(
      {
        organizationId: otherOrg,
        s2ActionId: copy.actionId,
        payload: body.payload,
        signatureBase64: body.signature,
        now: Date.now(),
        approvalId: otherApproval.approvalId,
        actionHash: otherApproval.actionHash,
      },
      db,
    );
    expect(crossOrg).toEqual({ ok: false, reason: 'digest-mismatch' });

    const otherNonce = `${tag}${'b'.repeat(48)}`.slice(0, 64);
    const wrongNonce = signed({ ...copy, nonce: otherNonce });
    const nonceResult = await decideDeliveredOwnerApproval(
      {
        organizationId,
        s2ActionId: copy.actionId,
        payload: wrongNonce.payload,
        signatureBase64: wrongNonce.signature,
        now: Date.now(),
        approvalId: approval.approvalId,
        actionHash: approval.actionHash,
      },
      db,
    );
    expect(nonceResult).toEqual({ ok: false, reason: 'digest-mismatch' });

    const tampered = signed({ ...copy, digest: 'f'.repeat(64) });
    const digestResult = await decideDeliveredOwnerApproval(
      {
        organizationId,
        s2ActionId: copy.actionId,
        payload: tampered.payload,
        signatureBase64: tampered.signature,
        now: Date.now(),
        approvalId: approval.approvalId,
        actionHash: approval.actionHash,
      },
      db,
    );
    expect(digestResult).toEqual({ ok: false, reason: 'digest-mismatch' });

    const stranger = await bindApproval(db, organizationId, `cr${tag}z`, 'z');
    const mismatch = await decideDeliveredOwnerApproval(
      {
        organizationId,
        s2ActionId: copy.actionId,
        payload: body.payload,
        signatureBase64: body.signature,
        now: Date.now(),
        approvalId: stranger.approvalId,
        actionHash: stranger.actionHash,
      },
      db,
    );
    expect(mismatch).toEqual({ ok: false, reason: 'action-mismatch' });

    const aged = await prepared(db, stamp(), new Date(Date.now() - 180_000));
    const agedApproval = await bindApproval(db, aged.organizationId, aged.requestId);
    const agedBody = signed(aged.copy);
    const expired = await decideDeliveredOwnerApproval(
      {
        organizationId: aged.organizationId,
        s2ActionId: aged.copy.actionId,
        payload: agedBody.payload,
        signatureBase64: agedBody.signature,
        now: Date.now(),
        approvalId: agedApproval.approvalId,
        actionHash: agedApproval.actionHash,
      },
      db,
    );
    expect(expired).toEqual({ ok: false, reason: 'expired' });
    expect(
      await db.coreActionEvent.count({
        where: {
          organizationId: { in: [organizationId, otherOrg, aged.organizationId] },
          kind: 'approval',
          actionId: { in: [actionId, aged.actionId] },
        },
      }),
    ).toBe(0);
  });
});
