// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

vi.mock('@/lib/core/turn-service', () => ({
  confirmTurn: vi.fn(async () => ({ conflict: true })),
}));

vi.mock('@/lib/core/s2-owner-gate', async () => {
  const actual = await vi.importActual<typeof import('@/lib/core/s2-owner-gate')>(
    '@/lib/core/s2-owner-gate',
  );
  return {
    ...actual,
    decideDeliveredOwnerApproval: vi.fn(actual.decideDeliveredOwnerApproval),
  };
});

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { POST as confirm } from '@/app/api/v1/core/confirm/route';
import { confirmTurn } from '@/lib/core/turn-service';
import { approvalPayload } from '../../../../packages/s2-action/src/owner-crypto.js';
import { flipEcdsaS, normalizeLowS } from '../../../../packages/s2-action/src/owner-signature.js';
import {
  decideDeliveredOwnerApproval,
  decideSyntheticOwnerApproval,
  enrollSyntheticOwnerKey,
  resetSyntheticOwnerEnrollment,
  setOwnerGateTestPublicKey,
} from '@/lib/core/s2-owner-gate';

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

  function syntheticReason(body: {
    s2ActionId: string;
    ownerPayload: string;
    ownerSignature: string;
  }): string {
    const decision = decideSyntheticOwnerApproval({
      s2ActionId: body.s2ActionId,
      payload: body.ownerPayload,
      signatureBase64: body.ownerSignature,
      now,
    });
    return decision.ok ? 'accepted' : decision.reason;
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
    expect(syntheticReason(base)).toBe('accepted');
    expect(syntheticReason(base)).toBe('replay');
    const route = await post(base);
    expect(route.status).toBe(409);
    expect(route.message).toContain('wrong-key');

    const expired = signed(enrolled, { expiresAt: now - 5_000, approvalNonce: 'e'.repeat(64) });
    expect(
      syntheticReason({
        s2ActionId: actionId,
        ownerPayload: expired.payload,
        ownerSignature: expired.signature,
      }),
    ).toBe('expired');

    const mismatched = signed(enrolled, {
      digest: 'f'.repeat(64),
      approvalNonce: '1'.repeat(64),
    });
    expect(
      syntheticReason({
        s2ActionId: actionId,
        ownerPayload: mismatched.payload,
        ownerSignature: mismatched.signature,
      }),
    ).toBe('digest-mismatch');

    const otherAction = signed(enrolled, {
      id: '1234567890abcdef',
      approvalNonce: '2'.repeat(64),
    });
    expect(
      syntheticReason({
        s2ActionId: actionId,
        ownerPayload: otherAction.payload,
        ownerSignature: otherAction.signature,
      }),
    ).toBe('action-mismatch');
  });

  it('rejects a signature past the TTL cap and a signature with no enrolled key', async () => {
    const tooLong = signed(enrolled, {
      expiresAt: now + 120_000 + 5_000,
      approvalNonce: '3'.repeat(64),
    });
    expect(
      syntheticReason({
        s2ActionId: actionId,
        ownerPayload: tooLong.payload,
        ownerSignature: tooLong.signature,
      }),
    ).toBe('ttl-exceeds-cap');

    resetSyntheticOwnerEnrollment();
    const fresh = signed(enrolled, { approvalNonce: '4'.repeat(64) });
    expect(
      decideSyntheticOwnerApproval({
        s2ActionId: actionId,
        payload: fresh.payload,
        signatureBase64: fresh.signature,
        now,
      }),
    ).toEqual({ ok: false, reason: 'not-enrolled' });
    enrollSyntheticOwnerKey({
      publicKeyPem: publicPem(enrolled),
      actionId,
      digest,
    });
    const production = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: fresh.payload,
      ownerSignature: fresh.signature,
    });
    expect(production.status).toBe(409);
    expect(production.message).toContain('wrong-key');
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
    expect(
      syntheticReason({
        s2ActionId: actionId,
        ownerPayload: good.payload,
        ownerSignature: (flipped ?? Buffer.alloc(0)).toString('base64'),
      }),
    ).toBe('bad-signature');
  });

  it('rejects a confirm with no owner signature before confirmTurn', async () => {
    vi.mocked(confirmTurn).mockClear();
    const result = await post({ approvalId: 'cap_test', actionHash: 'hash' });
    expect(result.status).toBe(403);
    expect(result.message).toContain('Owner signature is required');
    expect(confirmTurn).not.toHaveBeenCalled();
  });

  it('rejects a partial owner signature', async () => {
    vi.mocked(confirmTurn).mockClear();
    const result = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
    });
    expect(result.status).toBe(400);
    expect(result.message).toContain('required together');
    expect(confirmTurn).not.toHaveBeenCalled();
  });

  it('does not call confirmTurn when the production verdict fails', async () => {
    vi.mocked(confirmTurn).mockClear();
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
    expect(confirmTurn).not.toHaveBeenCalled();
  });

  it('refuses a test owner key when NODE_ENV is production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(() => setOwnerGateTestPublicKey(publicPem(enrolled))).toThrow(/production/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('still calls confirmTurn when the production owner check passes', async () => {
    vi.mocked(decideDeliveredOwnerApproval).mockResolvedValueOnce({ ok: true });
    vi.mocked(confirmTurn).mockClear();
    const result = await post({
      approvalId: 'cap_test',
      actionHash: 'hash',
      s2ActionId: actionId,
      ownerPayload: 'S2-OWNER-V2\n',
      ownerSignature: 'c2ln',
    });
    expect(result.status).toBe(409);
    expect(result.message).toBe('Approval was not confirmed.');
    expect(confirmTurn).toHaveBeenCalledWith(
      { organizationId: owner.organizationId, actorId: owner.ownerId },
      { approvalId: 'cap_test', actionHash: 'hash' },
    );
  });
});
