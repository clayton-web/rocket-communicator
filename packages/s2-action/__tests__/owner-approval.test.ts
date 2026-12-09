import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ACTION_TTL_MS } from '../src/ids.js';
import { evaluateOwnerApproval } from '../src/owner-approval.js';
import { approvalPayload } from '../src/owner-crypto.js';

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
  const signature = sign(null, Buffer.from(payload), input.privateKey);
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
      usedSignatureHashes: new Set(),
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
      usedSignatureHashes: new Set(),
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
      usedSignatureHashes: new Set([first.signatureHash]),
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

  it('still accepts the harness Ed25519 signature format', () => {
    const ed = generateKeyPairSync('ed25519');
    const payload = approvalPayload({
      id: actionId,
      digest,
      expiresAt: now + 1_000,
      cost: '0',
      approvalNonce: 'e'.repeat(64),
    });
    const signature = sign(null, Buffer.from(payload), ed.privateKey);
    expect(signature.length).toBe(64);
    expect(
      evaluateOwnerApproval({
        publicKeyPem: ed.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        payload,
        signature,
        actionId,
        expectedDigest: digest,
        now,
        ttlMs: ACTION_TTL_MS,
        usedSignatureHashes: new Set(),
      }).ok,
    ).toBe(true);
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
        usedSignatureHashes: new Set(),
      }),
    ).toEqual({ ok: false, reason: 'bad-signature' });
  });
});
