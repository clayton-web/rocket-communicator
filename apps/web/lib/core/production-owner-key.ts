import { createHash, createPublicKey } from 'node:crypto';

/**
 * Production owner public key. This is a public SPKI, not a secret.
 * Clayton authorized this exact key on Dec 9, 2026.
 * The pin is the SHA-256 of the DER SPKI, not a hosted environment variable.
 */
export const PRODUCTION_OWNER_SPKI_SHA256 =
  '1e8ca48e8566bb0b03e55190ab5b53901ac5d2e760b8118d268a3a2929832bc1';

export const PRODUCTION_OWNER_SPKI_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEnPigGvwNyh+fOz16mSML3G2Ctj2D
zyV5q74q2RCEvoRZiR2lbkPUkTYKQcucc0GYqV9IzTbNvMe0oOOmgdqYdA==
-----END PUBLIC KEY-----
`;

export function productionOwnerSpkiDer(): Buffer {
  return createPublicKey(PRODUCTION_OWNER_SPKI_PEM).export({
    type: 'spki',
    format: 'der',
  });
}

export function productionOwnerSpkiPin(): string {
  return createHash('sha256').update(productionOwnerSpkiDer()).digest('hex');
}

/** Fail closed if the committed PEM is not the authorized pin. */
export function productionOwnerPublicKeyPem(): string {
  if (productionOwnerSpkiPin() !== PRODUCTION_OWNER_SPKI_SHA256) {
    throw new Error('production owner SPKI pin does not match the committed key');
  }
  return PRODUCTION_OWNER_SPKI_PEM;
}
