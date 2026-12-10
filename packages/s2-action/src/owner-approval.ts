import { parseApprovalPayload, verifyApproval, type ApprovalClaims } from './owner-crypto.js';
import { isLowS, isP256PublicKey, replayKey } from './owner-signature.js';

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
  /** `actionId\\napprovalNonce` values already accepted. The jail also records this on disk. */
  readonly usedReplayKeys: ReadonlySet<string>;
}

export type OwnerApprovalDecision =
  { ok: true; replayKey: string; claims: ApprovalClaims } | { ok: false; reason: OwnerRejection };

/**
 * Decide whether a signature over the canonical S2 owner message may be accepted.
 * The public key is the registered owner key. A signature from any other key is rejected.
 */
export function evaluateOwnerApproval(input: OwnerApprovalDecisionInput): OwnerApprovalDecision {
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.actionId) return { ok: false, reason: 'action-mismatch' };
  if (claims.digest !== input.expectedDigest) return { ok: false, reason: 'digest-mismatch' };
  if (!isP256PublicKey(input.publicKeyPem)) return { ok: false, reason: 'wrong-key' };
  if (!isLowS(input.signature)) return { ok: false, reason: 'bad-signature' };
  let verified = false;
  try {
    verified = verifyApproval(input.publicKeyPem, input.payload, input.signature);
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }
  if (!verified) return { ok: false, reason: 'wrong-key' };
  if (claims.expiresAt > input.now + input.ttlMs) return { ok: false, reason: 'ttl-exceeds-cap' };
  if (input.now > claims.expiresAt) return { ok: false, reason: 'expired' };
  const key = replayKey(claims.id, claims.approvalNonce);
  if (input.usedReplayKeys.has(key)) return { ok: false, reason: 'replay' };
  return { ok: true, replayKey: key, claims };
}
