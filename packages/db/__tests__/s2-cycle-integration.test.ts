/**
 * Local S2 cycle across the four merged steps.
 * A scripted computer-use adapter (no live model) drives real Chrome in the S2
 * sandbox. The owner approval is the synthetic P-256 low-S signature. Postgres 17
 * then stores the run with the enrolled SPKI pinned.
 */
import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { SPEND_LIMITS_OFF } from '@aicaa/rocket-core';
import { createOperator } from '../../operator/src/session.ts';
import { ACTION_TTL_MS, actionDigest, approvalPayload } from '@aicaa/s2-action';
import {
  withAdapterRun,
  type AdapterPrepared,
  type AdapterSession,
  type LaunchResult,
} from '@aicaa/s2-action/testing';

function keptAdapter(
  keys: Parameters<typeof withAdapterRun>[0],
  fn: Parameters<typeof withAdapterRun>[1],
): ReturnType<typeof withAdapterRun> {
  return withAdapterRun(keys, fn, { retainRunDir: true });
}
import { signApproval } from '../../s2-action/src/owner-crypto.ts';
import { flipEcdsaS } from '../../s2-action/src/owner-signature.ts';
import {
  COOKIE_V1,
  GATE_ORIGIN,
  URLENCODED_BODY,
  URLENCODED_TYPE,
} from '../../s2-action/src/ids.ts';
import { describe, expect, it } from 'vitest';

import { createPrismaClient, type DbClient } from '../src/client/create-prisma-client.js';
import { importS2RunDirectory } from '../src/core/s2-history-import.js';
import { listS2ActionHistory, s2ChainIntact } from '../src/core/s2-history.js';

const DATABASE_URL = process.env.S2_CYCLE_DATABASE_URL;
const ORG = 'org-s2-cycle';

const SCRIPTED = {
  output: [
    {
      type: 'computer_call',
      call_id: 'call_cycle',
      status: 'completed',
      pending_safety_checks: [],
      actions: [{ type: 'click', button: 'left', x: 20, y: 20 }],
    },
  ],
  usage: { input_tokens: 1, output_tokens: 1 },
};

interface Keys {
  publicKeyPem: string;
  privateKeyPem: string;
}

function syntheticKey(): Keys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

function enrolledSpki(pem: string): string {
  const der = createPublicKey(pem).export({ type: 'spki', format: 'der' });
  return Buffer.from(der).toString('base64');
}

function database(): DbClient {
  if (!DATABASE_URL) {
    throw new Error('S2_CYCLE_DATABASE_URL is required for the S2 cycle integration.');
  }
  const url = new URL(DATABASE_URL);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
    throw new Error(`S2_CYCLE_DATABASE_URL must be loopback, got ${url.hostname}.`);
  }
  return createPrismaClient(DATABASE_URL);
}

async function adapterPrepared(session: AdapterSession, keys: Keys): Promise<void> {
  const operator = createOperator({
    provider: 'openai',
    now: () => Date.now(),
    price: { inputUsdPerToken: 0, outputUsdPerToken: 0 },
    browser: {
      async preview(action) {
        if (action.kind !== 'click') return { class: 'read_only' };
        const body = Buffer.from(URLENCODED_BODY);
        const bound = actionDigest({
          method: 'POST',
          url: `${GATE_ORIGIN}/submit`,
          body,
          contentType: URLENCODED_TYPE,
          cookie: COOKIE_V1,
        });
        if (
          bound.digest !== session.prepared.digest ||
          bound.bodySha256 !== session.prepared.bodySha256 ||
          bound.cookieSha256 !== session.prepared.cookieSha256
        ) {
          return { class: 'ambiguous' };
        }
        return {
          class: 'consequential',
          effect: {
            method: 'POST',
            url: `${GATE_ORIGIN}/submit`,
            body,
            contentType: URLENCODED_TYPE,
            cookie: COOKIE_V1,
          },
        };
      },
      async performReadOnly() {},
      async dispatch() {},
    },
    gate: {
      prepare() {
        return {
          ok: true,
          action: {
            id: session.prepared.id,
            digest: session.prepared.digest,
            expiresAt: session.prepared.expiresAt,
            cost: '0',
            summary: 'fixture submit',
          },
        };
      },
      authorize() {
        return { ok: true };
      },
      async execute() {
        return { ok: true, verification: 'verified' };
      },
      cancel() {},
    },
  });
  const started = operator.start({
    task: 'Submit the fixture form',
    permittedOrigins: [GATE_ORIGIN],
    attribution: {
      requestId: 'req-cycle',
      capabilityId: 'synthetic-ai-browse',
      capabilityVersion: '1',
      organizationId: ORG,
      actorId: 'owner-1',
    },
    spend: { taskUsd: 0, organizationMonthUsd: 0, globalMonthUsd: 0 },
    limits: SPEND_LIMITS_OFF,
    publicKeyPem: keys.publicKeyPem,
  });
  expect(started.ok).toBe(true);
  const waiting = await operator.step({ response: SCRIPTED });
  expect(waiting).toMatchObject({
    ok: true,
    disposition: 'awaiting_approval',
    prepared: { id: session.prepared.id, digest: session.prepared.digest },
  });
}

function signOwner(
  keys: Keys,
  prepared: AdapterPrepared,
  overrides: { digest?: string; expiresAt?: number; nonce?: string; highS?: boolean } = {},
): { payload: string; signature: string } {
  const payload = approvalPayload({
    id: prepared.id,
    digest: overrides.digest ?? prepared.digest,
    expiresAt: overrides.expiresAt ?? prepared.expiresAt,
    cost: '0',
    approvalNonce: overrides.nonce ?? randomBytes(32).toString('hex'),
  });
  const low = signApproval(keys.privateKeyPem, payload);
  const signature = overrides.highS ? flipEcdsaS(low) : low;
  if (!signature) throw new Error('signature was not produced');
  return { payload, signature: signature.toString('base64') };
}

async function assertExecuteReachesNothing(
  session: AdapterSession,
  issuedNames: readonly string[],
): Promise<void> {
  const fixture = path.join(session.runDir, 'fixture.log');
  const before = readFileSync(fixture, 'utf8');
  expect(before.includes('"kind":"effect"')).toBe(false);
  // A refused approval leaves no ticket, so the forced dispatch must be a gate refusal.
  // Retry once only for an explicit transport failure. `sent` and every other result fail
  // immediately. The message on that failure is the actual result, so a later flake is diagnosable.
  // Effects stay 0 and the fixture log is unchanged before that one re-send.
  const gateRefusals = ['no-ticket', 'not-armed'];
  // driver-failed is the adapter record of a thrown driver-error. E-prefixed codes are transport.
  const transportFailure = (reason: string | undefined): boolean =>
    reason === 'driver-error' || reason === 'driver-failed' || /^E[A-Z0-9_]+$/.test(reason ?? '');
  let executed = await session.execute();
  if (!gateRefusals.includes(executed.reason ?? '')) {
    if (executed.reason === 'sent' || !transportFailure(executed.reason)) {
      expect(gateRefusals, `first execute: ${JSON.stringify(executed)}`).toContain(executed.reason);
    }
    expect(executed.effects, `first execute: ${JSON.stringify(executed)}`).toBe(0);
    expect(readFileSync(fixture, 'utf8'), `first execute: ${JSON.stringify(executed)}`).toBe(
      before,
    );
    executed = await session.execute();
  }
  expect(gateRefusals, JSON.stringify(executed)).toContain(executed.reason);
  expect(executed.effects).toBe(0);
  expect(readFileSync(fixture, 'utf8')).toBe(before);
  expect(readdirSync(path.join(session.runDir, 'issued')).sort()).toEqual([...issuedNames].sort());
}

async function remember(
  result: LaunchResult,
  keys: Keys,
  enrolled = enrolledSpki(keys.publicKeyPem),
) {
  expect(result.error, JSON.stringify(result)).toBeUndefined();
  expect(result.runDir).toBeTruthy();
  const db = database();
  try {
    const imported = await importS2RunDirectory(db, {
      organizationId: ORG,
      runDir: result.runDir ?? '',
      enrolledSignerSpki: enrolled,
    });
    const rows = await listS2ActionHistory(db, ORG, imported.actionId);
    expect(s2ChainIntact(rows)).toBe(true);
    const dumped = JSON.stringify(rows);
    expect(dumped).not.toContain(URLENCODED_BODY);
    expect(dumped).not.toContain(COOKIE_V1);
    expect(dumped).not.toContain('BEGIN PRIVATE KEY');
    return { imported, rows };
  } finally {
    if (result.runDir) rmSync(result.runDir, { recursive: true, force: true });
    await db.$disconnect();
  }
}

describe('S2 cycle across Chrome, the adapter, owner approval, and Postgres', () => {
  it('drives the S2 cycle through the scripted adapter', async () => {
    const keys = syntheticKey();
    const result = await keptAdapter(keys, async (session) => {
      await adapterPrepared(session, keys);
      const signed = signOwner(keys, session.prepared);
      const issued = await session.authorize(signed);
      expect(issued.decision).toBe('issued');
      const executed = await session.execute();
      expect(executed.reason).toBe('sent');
      expect(executed.effects).toBe(1);
    });
    expect(result.error, JSON.stringify(result)).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.effects).toBe(1);
    const { imported, rows } = await remember(result, keys);
    expect(imported.verification.ok).toBe(true);
    expect(rows.find((row) => row.kind === 'verification')?.decision).toBe('matched');
    expect(rows.map((row) => row.kind)).toEqual(
      expect.arrayContaining([
        'approval',
        'action_prepared',
        'ticket_issued',
        'gate_dispatch',
        'ticket_consumed',
        'verification',
      ]),
    );
  });

  it('refuses a replayed approval and records it as not matched', async () => {
    const keys = syntheticKey();
    const nonce = randomBytes(32).toString('hex');
    const result = await keptAdapter(keys, async (session) => {
      await adapterPrepared(session, keys);
      const first = signOwner(keys, session.prepared, { nonce });
      const second = signOwner(keys, session.prepared, { nonce });
      expect(first.signature).not.toBe(second.signature);
      expect((await session.authorize(first)).decision).toBe('issued');
      const replayed = await session.authorize(second);
      expect(replayed.decision).not.toBe('issued');
      expect(replayed.reason).toBe('already-issued');
      await assertExecuteReachesNothing(session, [`${session.prepared.id}.${nonce}`]);
    });
    expect(result.effects).toBe(0);
    const { rows } = await remember(result, keys);
    expect(rows.find((row) => row.kind === 'verification')?.decision).not.toBe('matched');
    expect(rows.some((row) => row.kind === 'security_stop' || row.kind === 'verification')).toBe(
      true,
    );
    expect(rows.some((row) => row.kind === 'gate_dispatch')).toBe(false);
  });

  it('refuses a tampered digest and records a security stop', async () => {
    const keys = syntheticKey();
    const result = await keptAdapter(keys, async (session) => {
      await adapterPrepared(session, keys);
      const signed = signOwner(keys, session.prepared, { digest: 'b'.repeat(64) });
      const denied = await session.authorize(signed);
      expect(denied.reason).toBe('digest-mismatch');
      await assertExecuteReachesNothing(session, []);
    });
    expect(result.effects).toBe(0);
    const { rows } = await remember(result, keys);
    expect(rows.find((row) => row.kind === 'security_stop')?.decision).toBe('digest-mismatch');
    expect(rows.find((row) => row.kind === 'verification')?.decision).not.toBe('matched');
    expect(rows.some((row) => row.kind === 'gate_dispatch')).toBe(false);
  });

  it('refuses an expired approval and an approval past the TTL cap', async () => {
    const expiredKeys = syntheticKey();
    const expired = await keptAdapter(expiredKeys, async (session) => {
      await adapterPrepared(session, expiredKeys);
      const signed = signOwner(expiredKeys, session.prepared, { expiresAt: Date.now() - 5_000 });
      expect((await session.authorize(signed)).reason).toBe('expired');
      await assertExecuteReachesNothing(session, []);
    });
    expect(expired.effects).toBe(0);
    const expiredRows = await remember(expired, expiredKeys);
    expect(expiredRows.rows.find((row) => row.kind === 'security_stop')?.decision).toBe('expired');
    expect(expiredRows.rows.find((row) => row.kind === 'verification')?.decision).not.toBe(
      'matched',
    );

    const capKeys = syntheticKey();
    const capped = await keptAdapter(capKeys, async (session) => {
      await adapterPrepared(session, capKeys);
      const signed = signOwner(capKeys, session.prepared, {
        expiresAt: Date.now() + ACTION_TTL_MS + 10_000,
      });
      expect((await session.authorize(signed)).reason).toBe('ttl-exceeds-cap');
      await assertExecuteReachesNothing(session, []);
    });
    expect(capped.effects).toBe(0);
    const cappedRows = await remember(capped, capKeys);
    expect(cappedRows.rows.find((row) => row.kind === 'security_stop')?.decision).toBe(
      'ttl-exceeds-cap',
    );
    expect(cappedRows.rows.some((row) => row.kind === 'gate_dispatch')).toBe(false);
  });

  it('refuses an unpinned signer and records a security stop', async () => {
    const keys = syntheticKey();
    const other = syntheticKey();
    const result = await keptAdapter(keys, async (session) => {
      await adapterPrepared(session, keys);
      const signed = signOwner(other, session.prepared);
      expect((await session.authorize(signed)).reason).toBe('wrong-key');
      await assertExecuteReachesNothing(session, []);
    });
    expect(result.effects).toBe(0);
    const { rows } = await remember(result, keys);
    expect(rows.find((row) => row.kind === 'security_stop')?.decision).toBe('wrong-key');
    expect(rows.find((row) => row.kind === 'verification')?.decision).not.toBe('matched');
    expect(rows.some((row) => row.kind === 'gate_dispatch')).toBe(false);
  });

  it('refuses a high-S signature and records a security stop', async () => {
    const keys = syntheticKey();
    const result = await keptAdapter(keys, async (session) => {
      await adapterPrepared(session, keys);
      const signed = signOwner(keys, session.prepared, { highS: true });
      expect((await session.authorize(signed)).reason).toBe('bad-signature');
      await assertExecuteReachesNothing(session, []);
    });
    expect(result.effects).toBe(0);
    const { rows } = await remember(result, keys);
    expect(rows.find((row) => row.kind === 'security_stop')?.decision).toBe('bad-signature');
    expect(rows.find((row) => row.kind === 'verification')?.decision).not.toBe('matched');
    expect(rows.some((row) => row.kind === 'gate_dispatch')).toBe(false);
  });

  it('ignores an adapter command the executor writes into control/', async () => {
    const keys = syntheticKey();
    const result = await keptAdapter(keys, async (session) => {
      await adapterPrepared(session, keys);
      const signed = signOwner(keys, session.prepared);
      expect((await session.authorize(signed)).decision).toBe('issued');
      const approvalPath = path.join(session.runDir, 'approvals', `${session.prepared.id}.json`);
      const before = readFileSync(approvalPath, 'utf8');
      const issuedBefore = readdirSync(path.join(session.runDir, 'issued'));
      const planted = await session.plantExecutorCommand();
      const followUp = await session.status();
      expect(followUp.reason).toBe('ready');
      expect(followUp.issued).toBe('1');
      expect(planted.ignored).toBe('1');
      expect(planted.reason).toBe('planted');
      const plantedPath = path.join(session.runDir, 'control', 'adapter-cmd.json');
      expect(existsSync(plantedPath)).toBe(true);
      expect(readFileSync(plantedPath, 'utf8')).toContain('executor-chosen');
      expect(readFileSync(approvalPath, 'utf8')).toBe(before);
      expect(readdirSync(path.join(session.runDir, 'issued'))).toEqual(issuedBefore);
      expect(
        readFileSync(path.join(session.runDir, 'fixture.log'), 'utf8').includes('"kind":"effect"'),
      ).toBe(false);
    });
    expect(result.effects).toBe(0);
    expect(result.error, JSON.stringify(result)).toBeUndefined();
    if (result.runDir) rmSync(result.runDir, { recursive: true, force: true });
  });
});
