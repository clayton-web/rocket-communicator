// @vitest-environment node
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { actionDigestFromHashes } from '../../../../packages/s2-action/src/binding.js';
import { ACTION_TTL_MS } from '../../../../packages/s2-action/src/ids.js';
import { evaluateOwnerApproval } from '../../../../packages/s2-action/src/owner-approval.js';
import { approvalPayload } from '../../../../packages/s2-action/src/owner-crypto.js';
import { normalizeLowS } from '../../../../packages/s2-action/src/owner-signature.js';
import { PREPARED_OWNER_TTL_MS, preparedActionDigest } from '@/lib/core/s2-owner-store';
import { intendedOperationKey, UNAPPROVED_PREPARE_SKEW_MS } from '@/lib/core/s2-owner-writer';

const MATERIAL = {
  method: 'POST',
  url: 'https://10.88.1.1:8443/submit',
  host: '10.88.1.1:8443',
  bodySha256: '8575c7bfc1f181354887fe1ae7d3e3675bf73b249ff8fc92cf9c0317cf4703ad',
  contentType: 'application/x-www-form-urlencoded',
  cookieSha256: 'c9dd64414b1f0e1286190eedab1e976de363b2b6d6d435f84ea20c510248bdb7',
} as const;

describe('prepared writer parity with the S2 owner gate', () => {
  it('uses the gate digest and the 120 second cap', () => {
    expect(PREPARED_OWNER_TTL_MS).toBe(ACTION_TTL_MS);
    expect(PREPARED_OWNER_TTL_MS).toBe(120_000);
    expect(preparedActionDigest(MATERIAL)).toBe(actionDigestFromHashes(MATERIAL));
  });

  it('keys the intended operation without the payload digest', () => {
    const base = 'https://10.88.1.1:8443/submit';
    const key = intendedOperationKey('POST', base);
    const same = [
      'https://10.88.1.1:8443/submit/',
      'https://10.88.1.1:8443//submit',
      'https://10.88.1.1:8443/%73ubmit',
      'https://10.88.1.1:8443/SUBMIT',
      'https://10.88.1.1:8443/submit;x=1',
      'https://10.88.1.1.:8443/submit',
      'https://10.88.1.1:8443/submit?x=1',
      'https://10.88.1.1:8443/submit#section',
      'https://10.88.1.1:8443/submit%20',
    ];
    for (const url of same) {
      expect(intendedOperationKey('POST', url), url).toBe(key);
      expect(intendedOperationKey('GET', url), url).toBe(key);
    }
    expect(intendedOperationKey('POST', 'https://xn--bcher-kva.example/submit')).toBe(
      intendedOperationKey('GET', 'https://bücher.example/submit'),
    );
    expect(intendedOperationKey('POST', 'https://10.88.1.1:8443/other')).not.toBe(key);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(PREPARED_OWNER_TTL_MS + UNAPPROVED_PREPARE_SKEW_MS).toBe(125_000);
  });

  it('accepts the writer payload once and refuses replay, a bad digest, and a late expiry', () => {
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const digest = preparedActionDigest(MATERIAL);
    const now = 1_700_000_000_000;
    const actionId = 'actparity';
    const nonce = randomBytes(32).toString('hex');
    const payload = approvalPayload({
      id: actionId,
      digest,
      expiresAt: now + PREPARED_OWNER_TTL_MS,
      cost: '0',
      approvalNonce: nonce,
    });
    const signature = normalizeLowS(sign(null, Buffer.from(payload), pair.privateKey));
    const accepted = evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: digest,
      now,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set(),
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    const replay = evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: digest,
      now,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set([accepted.replayKey]),
    });
    expect(replay).toEqual({ ok: false, reason: 'replay' });
    const tampered = evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: 'f'.repeat(64),
      now,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set(),
    });
    expect(tampered).toEqual({ ok: false, reason: 'digest-mismatch' });
    const late = evaluateOwnerApproval({
      publicKeyPem,
      payload,
      signature,
      actionId,
      expectedDigest: digest,
      now: now + PREPARED_OWNER_TTL_MS + 1,
      ttlMs: ACTION_TTL_MS,
      usedReplayKeys: new Set(),
    });
    expect(late).toEqual({ ok: false, reason: 'expired' });
    const tooLong = approvalPayload({
      id: actionId,
      digest,
      expiresAt: now + PREPARED_OWNER_TTL_MS + 1,
      cost: '0',
      approvalNonce: nonce,
    });
    const longSignature = normalizeLowS(sign(null, Buffer.from(tooLong), pair.privateKey));
    expect(
      evaluateOwnerApproval({
        publicKeyPem,
        payload: tooLong,
        signature: longSignature,
        actionId,
        expectedDigest: digest,
        now,
        ttlMs: ACTION_TTL_MS,
        usedReplayKeys: new Set(),
      }),
    ).toEqual({ ok: false, reason: 'ttl-exceeds-cap' });
  });
});
