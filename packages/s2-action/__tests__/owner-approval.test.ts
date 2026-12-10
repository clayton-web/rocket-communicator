import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { actionDigestFromHashes } from '../src/binding.js';
import { ACTION_TTL_MS } from '../src/ids.js';
import { evaluateOwnerApproval } from '../src/owner-approval.js';
import { approvalPayload } from '../src/owner-crypto.js';
import { flipEcdsaS, normalizeLowS } from '../src/owner-signature.js';

const SHARED_HIGH_S = Buffer.from(
  '3045022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0' +
    '022100ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc63254f',
  'hex',
);
const SHARED_LOW_S = Buffer.from(
  '3025022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0020102',
  'hex',
);

const now = 1_700_000_000_000;
const actionId = 'abcdef0123456789';
const digest = 'a'.repeat(64);

function p256() {
  return generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
}

function pem(key: ReturnType<typeof p256>['publicKey']): string {
  return key.export({ type: 'spki', format: 'pem' }).toString();
}

function signed(input: {
  privateKey: ReturnType<typeof p256>['privateKey'];
  id?: string;
  digest?: string;
  expiresAt?: number;
  cost?: string;
  approvalNonce?: string;
}) {
  const payload = approvalPayload({
    id: input.id ?? actionId,
    digest: input.digest ?? digest,
    expiresAt: input.expiresAt ?? now + 1_000,
    cost: input.cost ?? '0',
    approvalNonce: input.approvalNonce ?? 'n'.repeat(64),
  });
  const signature = normalizeLowS(sign(null, Buffer.from(payload), input.privateKey));
  return { payload, signature };
}

describe('registered owner approval', () => {
  const owner = p256();
  const publicKeyPem = pem(owner.publicKey);

  function decide(
    overrides: Partial<Parameters<typeof evaluateOwnerApproval>[0]> = {},
    material: Parameters<typeof signed>[0] = { privateKey: owner.privateKey },
  ) {
    const { payload, signature } = signed(material);
    return evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: digest,
      now,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set(),
      ...overrides,
    });
  }

  it('accepts an Android-style P-256 signature of the canonical message', () => {
    const decision = decide();
    expect(decision.ok).toBe(true);
  });

  it('rejects a signature from a different key', () => {
    const other = p256();
    const decision = decide({}, { privateKey: other.privateKey });
    expect(decision).toEqual({ ok: false, reason: 'wrong-key' });
  });

  it('rejects a replay of the same signature', () => {
    const { payload, signature } = signed({ privateKey: owner.privateKey });
    const first = evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: digest,
      now,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set(),
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: digest,
      now,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set([first.replayKey]),
    });
    expect(second).toEqual({ ok: false, reason: 'replay' });
  });

  it('rejects an expired approval and one past the TTL cap', () => {
    expect(decide({}, { privateKey: owner.privateKey, expiresAt: now - 1 })).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(
      decide({}, { privateKey: owner.privateKey, expiresAt: now + ACTION_TTL_MS + 1 }),
    ).toEqual({ ok: false, reason: 'ttl-exceeds-cap' });
    expect(decide({}, { privateKey: owner.privateKey, expiresAt: now + ACTION_TTL_MS }).ok).toBe(
      true,
    );
  });

  it('rejects a mismatched digest and an approval for a different action id', () => {
    expect(decide({ expectedDigest: 'b'.repeat(64) })).toEqual({
      ok: false,
      reason: 'digest-mismatch',
    });
    expect(decide({}, { privateKey: owner.privateKey, id: '1234567890abcdef' })).toEqual({
      ok: false,
      reason: 'action-mismatch',
    });
  });

  it('accepts only a P-256 key and rejects a high-S signature of the same message', () => {
    const ed = generateKeyPairSync('ed25519');
    const payload = approvalPayload({
      id: actionId,
      digest,
      expiresAt: now + 1_000,
      cost: '0',
      approvalNonce: 'e'.repeat(64),
    });
    expect(
      evaluateOwnerApproval({
        publicKeyPem: ed.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        payload,
        signature: sign(null, Buffer.from(payload), ed.privateKey),
        actionId,
        expectedDigest: digest,
        now,
        ttlMs: ACTION_TTL_MS,
        usedReplayKeys: new Set(),
      }),
    ).toEqual({ ok: false, reason: 'wrong-key' });

    const { payload: lowPayload, signature: low } = signed({ privateKey: owner.privateKey });
    const flipped = flipEcdsaS(low);
    expect(flipped).not.toBeNull();
    expect(
      evaluateOwnerApproval({
        publicKeyPem,
        payload: lowPayload,
        signature: flipped ?? Buffer.alloc(0),
        actionId,
        expectedDigest: digest,
        now,
        ttlMs: ACTION_TTL_MS,
        usedReplayKeys: new Set(),
      }),
    ).toEqual({ ok: false, reason: 'bad-signature' });
  });

  it('matches the shared Android digest vector', () => {
    expect(
      actionDigestFromHashes({
        method: 'POST',
        url: 'https://10.88.1.1:8443/submit',
        host: '10.88.1.1:8443',
        bodySha256: '8575c7bfc1f181354887fe1ae7d3e3675bf73b249ff8fc92cf9c0317cf4703ad',
        contentType: 'application/x-www-form-urlencoded',
        cookieSha256: 'c9dd64414b1f0e1286190eedab1e976de363b2b6d6d435f84ea20c510248bdb7',
      }),
    ).toBe('9371100dbe14d2e23e9cdbe45df505a5a424697a16bef823b82f782d56bbe4a4');
  });

  it('normalizes the shared high-S vector to the Android bytes', () => {
    expect(normalizeLowS(SHARED_HIGH_S)).toEqual(SHARED_LOW_S);
  });

  it('rejects a malformed signature', () => {
    const { payload } = signed({ privateKey: owner.privateKey });
    expect(
      evaluateOwnerApproval({
        publicKeyPem,
        payload,
        signature: Buffer.from([0x30]),
        actionId,
        expectedDigest: digest,
        now,
        ttlMs: ACTION_TTL_MS,
        usedReplayKeys: new Set(),
      }),
    ).toEqual({ ok: false, reason: 'bad-signature' });
  });
});
