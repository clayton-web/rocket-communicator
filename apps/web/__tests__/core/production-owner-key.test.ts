// @vitest-environment node
import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { approvalPayload } from '../../../../packages/s2-action/src/owner-crypto.js';
import { normalizeLowS } from '../../../../packages/s2-action/src/owner-signature.js';
import {
  PRODUCTION_OWNER_SPKI_PEM,
  PRODUCTION_OWNER_SPKI_SHA256,
  productionOwnerPublicKeyPem,
  productionOwnerSpkiDer,
  productionOwnerSpkiPin,
} from '@/lib/core/production-owner-key';
import {
  decideDeliveredOwnerApproval,
  enrollSyntheticOwnerKey,
  resetSyntheticOwnerEnrollment,
} from '@/lib/core/s2-owner-gate';

const PIN = '1e8ca48e8566bb0b03e55190ab5b53901ac5d2e760b8118d268a3a2929832bc1';

describe('production owner SPKI pin', () => {
  it('recomputes SHA-256 over the DER SPKI and requires an uncompressed P-256 point', () => {
    const der = productionOwnerSpkiDer();
    expect(productionOwnerSpkiPin()).toBe(PIN);
    expect(PRODUCTION_OWNER_SPKI_SHA256).toBe(PIN);
    expect(productionOwnerPublicKeyPem()).toBe(PRODUCTION_OWNER_SPKI_PEM);
    const key = createPublicKey(PRODUCTION_OWNER_SPKI_PEM);
    expect(key.asymmetricKeyType).toBe('ec');
    expect(key.asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
    expect(der.length).toBe(91);
    expect(der[der.length - 65]).toBe(0x04);
    expect(der[der.length - 66]).toBe(0x00);
  });

  it('does not accept a synthetic key as a production owner approval', async () => {
    resetSyntheticOwnerEnrollment();
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const actionId = 'abcdef0123456789';
    const digest = 'c'.repeat(64);
    enrollSyntheticOwnerKey({ publicKeyPem, actionId, digest });
    const payload = approvalPayload({
      id: actionId,
      digest,
      expiresAt: Date.now() + 30_000,
      cost: '0',
      approvalNonce: 'd'.repeat(64),
    });
    const signature = normalizeLowS(sign(null, Buffer.from(payload), pair.privateKey)).toString(
      'base64',
    );
    await expect(
      decideDeliveredOwnerApproval({
        organizationId: 'org_test_123',
        s2ActionId: actionId,
        payload,
        signatureBase64: signature,
        now: Date.now(),
        approvalId: 'cap_test',
        actionHash: 'hash',
      }),
    ).resolves.toEqual({ ok: false, reason: 'wrong-key' });
    resetSyntheticOwnerEnrollment();
  });
});
