import { createHash } from 'node:crypto';
import { parseApprovalPayload, verifyApproval, type ApprovalClaims } from './owner-crypto.js';

export type OwnerRejection =
  | 'bad-signature'
  | 'wrong-key'
  | 'replay'
  | 'expired'
  | 'ttl-exceeds-cap'
  | 'digest-mismatch'
  | 'action-mismatch';

export interface OwnerApprovalDecisionInput {
  readonly publicKeyPem: string;
  readonly payload: string;
  readonly signature: Buffer;
  readonly actionId: string;
  readonly expectedDigest: string;
  readonly now: number;
  readonly ttlMs: number;
  /** Signature hashes already accepted. The jail also records this on disk. */
  readonly usedSignatureHashes: ReadonlySet<string>;
}

export type OwnerApprovalDecision =
  | { ok: true; signatureHash: string; claims: ApprovalClaims }
  | { ok: false; reason: OwnerRejection };

export function signatureHash(signature: Buffer): string {
  return createHash('sha256').update(signature).digest('hex');
}

/** ECDSA and Ed25519 signatures this verifier accepts are DER (or raw Ed25519, 64 bytes). */
function isDerSignature(signature: Buffer): boolean {
  if (signature.length === 64) return true;
  return signature.length >= 8 && signature[0] === 0x30;
}

/**
 * Decide whether a signature over the canonical S2 owner message may be accepted.
 * The public key is the registered owner key. A signature from any other key is rejected.
 */
export function evaluateOwnerApproval(input: OwnerApprovalDecisionInput): OwnerApprovalDecision {
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.actionId) return { ok: false, reason: 'action-mismatch' };
  if (claims.digest !== input.expectedDigest) return { ok: false, reason: 'digest-mismatch' };
  if (!isDerSignature(input.signature)) return { ok: false, reason: 'bad-signature' };
  let verified = false;
  try {
    verified = verifyApproval(input.publicKeyPem, input.payload, input.signature);
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }
  if (!verified) return { ok: false, reason: 'wrong-key' };
  if (claims.expiresAt > input.now + input.ttlMs) return { ok: false, reason: 'ttl-exceeds-cap' };
  if (input.now > claims.expiresAt) return { ok: false, reason: 'expired' };
  const hash = signatureHash(input.signature);
  if (input.usedSignatureHashes.has(hash)) return { ok: false, reason: 'replay' };
  return { ok: true, signatureHash: hash, claims };
}
