// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

vi.mock('@/lib/core/turn-service', () => ({
  confirmTurn: vi.fn(async () => ({ conflict: true })),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { POST as confirm } from '@/app/api/v1/core/confirm/route';
import { approvalPayload } from '../../../../packages/s2-action/src/owner-crypto.js';
import { flipEcdsaS, normalizeLowS } from '../../../../packages/s2-action/src/owner-signature.js';
import { enrollSyntheticOwnerKey, resetSyntheticOwnerEnrollment } from '@/lib/core/s2-owner-gate';

const owner = {
  ownerId: 'owner-1',
  organizationId: 'org_test_123',
  role: 'owner' as const,
  displayName: 'Owner',
};

const actionId = 'abcdef0123456789';
const digest = 'c'.repeat(64);
const now = Date.now();

function keyPair() {
  return generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
}

function publicPem(pair: ReturnType<typeof keyPair>): string {
  return pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
}

function signed(
  pair: ReturnType<typeof keyPair>,
  overrides: Partial<Parameters<typeof approvalPayload>[0]> = {},
) {
  const payload = approvalPayload({
    id: actionId,
    digest,
    expiresAt: now + 30_000,
    cost: '0',
    approvalNonce: 'd'.repeat(64),
    ...overrides,
  });
  const signature = normalizeLowS(sign(null, Buffer.from(payload), pair.privateKey)).toString(
    'base64',
  );
  return { payload, signature };
}

function request(body: unknown): Request {
  return new Request('http://127.0.0.1/api/v1/core/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('confirm route owner signature', () => {
  const enrolled = keyPair();

  beforeEach(() => {
    resetSyntheticOwnerEnrollment();
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    enrollSyntheticOwnerKey({
      publicKeyPem: publicPem(enrolled),
      actionId,
      digest,
    });
  });

  afterEach(() => {
    resetSyntheticOwnerEnrollment();
    delete process.env.CORE_ENABLED;
  });

  async function post(body: Record<string, string>) {
    const response = await confirm(request(body));
    const json = (await response.json()) as { error?: { message?: string } };
    return { status: response.status, message: json.error?.message ?? '' };
  }

  it('rejects a signature from a different key', async () => {
    const other = signed(keyPair());
    const result = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: other.payload,
      ownerSignature: other.signature,
    });
    expect(result.status).toBe(409);
    expect(result.message).toContain('wrong-key');
  });

  it('rejects a replay, an expired approval, a mismatched digest, and another action id', async () => {
    const good = signed(enrolled);
    const base = {
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: good.payload,
      ownerSignature: good.signature,
    };
    const first = await post(base);
    expect(first.status).toBe(409);
    expect(first.message).toBe('Approval was not confirmed.');
    const replay = await post(base);
    expect(replay.message).toContain('replay');

    const expired = signed(enrolled, { expiresAt: now - 5_000, approvalNonce: 'e'.repeat(64) });
    expect(
      (
        await post({
          ...base,
          ownerPayload: expired.payload,
          ownerSignature: expired.signature,
        })
      ).message,
    ).toContain('expired');

    const mismatched = signed(enrolled, {
      digest: 'f'.repeat(64),
      approvalNonce: '1'.repeat(64),
    });
    expect(
      (
        await post({
          ...base,
          ownerPayload: mismatched.payload,
          ownerSignature: mismatched.signature,
        })
      ).message,
    ).toContain('digest-mismatch');

    const otherAction = signed(enrolled, {
      id: '1234567890abcdef',
      approvalNonce: '2'.repeat(64),
    });
    expect(
      (
        await post({
          ...base,
          s2ActionId: actionId,
          ownerPayload: otherAction.payload,
          ownerSignature: otherAction.signature,
        })
      ).message,
    ).toContain('action-mismatch');
  });

  it('rejects a signature past the TTL cap and a signature with no enrolled key', async () => {
    const tooLong = signed(enrolled, {
      expiresAt: now + 120_000 + 5_000,
      approvalNonce: '3'.repeat(64),
    });
    const capped = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: tooLong.payload,
      ownerSignature: tooLong.signature,
    });
    expect(capped.message).toContain('ttl-exceeds-cap');

    resetSyntheticOwnerEnrollment();
    const fresh = signed(enrolled, { approvalNonce: '4'.repeat(64) });
    const missing = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: fresh.payload,
      ownerSignature: fresh.signature,
    });
    expect(missing.message).toBe('Owner key is not enrolled.');
  });

  it('rejects a high-S signature of an otherwise valid approval', async () => {
    const good = signed(enrolled, { approvalNonce: 'a'.repeat(64) });
    const flipped = flipEcdsaS(Buffer.from(good.signature, 'base64'));
    expect(flipped).not.toBeNull();
    const result = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: good.payload,
      ownerSignature: (flipped ?? Buffer.alloc(0)).toString('base64'),
    });
    expect(result.status).toBe(409);
    expect(result.message).toContain('bad-signature');
  });

  it('still accepts a confirm body that has no owner signature fields', async () => {
    const result = await post({ approvalId: 'cap_test', actionHash: 'hash' });
    expect(result.status).toBe(409);
    expect(result.message).toBe('Approval was not confirmed.');
  });
});
