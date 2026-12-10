// @vitest-environment node
/**
 * Durable S2 owner gate on loopback PostgreSQL.
 * Skipped unless AICAA_PG_CONCURRENCY_URL names a loopback server with migrations applied.
 * Nothing here talks to a hosted database.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPrismaClient, type DbClient } from '@aicaa/db';
import { actionDigestFromHashes } from '../../../packages/s2-action/src/binding.js';
import { approvalPayload } from '../../../packages/s2-action/src/owner-crypto.js';
import { normalizeLowS } from '../../../packages/s2-action/src/owner-signature.js';
import { decideDeliveredOwnerApproval, setOwnerGateTestPublicKey } from '@/lib/core/s2-owner-gate';
import { prepareS2OwnerAction } from '@/lib/core/s2-owner-store';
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
  });

  afterAll(async () => {
    setOwnerGateTestPublicKey(null);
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

  async function prepared(db: DbClient, tag: string) {
    const organizationId = `org${tag}`;
    const requestId = `cr${tag}${tag}`.slice(0, 35);
    const actionId = tag;
    const nonce = `${tag}${tag}${tag}${tag}`;
    const copy = await prepareS2OwnerAction(db, {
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
    });
    return { copy, organizationId, actionId };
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
    const tag = stamp();
    const { copy, organizationId, actionId } = await prepared(writer, tag);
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
    });
    expect(accepted).toEqual({ ok: true });
    const replay = await decideDeliveredOwnerApproval({
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now,
    });
    expect(replay).toEqual({ ok: false, reason: 'replay' });

    setOwnerGateTestPublicKey(null);
    const wrongKey = await decideDeliveredOwnerApproval({
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now,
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
    const tag = stamp();
    const { copy, organizationId } = await prepared(left, tag);
    setOwnerGateTestPublicKey(publicPem(pair));
    const body = signed(copy);
    const input = {
      organizationId,
      s2ActionId: copy.actionId,
      payload: body.payload,
      signatureBase64: body.signature,
      now: Date.now(),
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
});
