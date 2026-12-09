import {
  evaluateOwnerApproval,
  type OwnerRejection,
} from '../../../../packages/s2-action/src/owner-approval.js';
import { parseApprovalPayload } from '../../../../packages/s2-action/src/owner-crypto.js';
import { ACTION_TTL_MS } from '../../../../packages/s2-action/src/ids.js';

/**
 * In-process registry for a synthetic owner key and the prepared action it may sign.
 * Operational enrollment is not this function and is not an HTTP route.
 */
interface PreparedAction {
  readonly digest: string;
}

let publicKeyPem: string | null = null;
const prepared = new Map<string, PreparedAction>();
const usedSignatureHashes = new Set<string>();

export function resetSyntheticOwnerEnrollment(): void {
  publicKeyPem = null;
  prepared.clear();
  usedSignatureHashes.clear();
}

export function enrollSyntheticOwnerKey(input: {
  publicKeyPem: string;
  actionId: string;
  digest: string;
}): void {
  if (!input.publicKeyPem.includes('PUBLIC KEY')) {
    throw new Error('synthetic owner key must be an SPKI PEM');
  }
  if (!input.actionId || !input.digest) {
    throw new Error('synthetic enrollment needs an action id and digest');
  }
  publicKeyPem = input.publicKeyPem;
  prepared.set(input.actionId, { digest: input.digest });
}

export type DeliveredOwnerDecision =
  { ok: true } | { ok: false; reason: OwnerRejection | 'not-enrolled' };

export function decideDeliveredOwnerApproval(input: {
  s2ActionId: string;
  payload: string;
  signatureBase64: string;
  now: number;
}): DeliveredOwnerDecision {
  if (!publicKeyPem) return { ok: false, reason: 'not-enrolled' };
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.s2ActionId) return { ok: false, reason: 'action-mismatch' };
  const action = prepared.get(input.s2ActionId);
  if (!action) return { ok: false, reason: 'digest-mismatch' };
  const signature = Buffer.from(input.signatureBase64, 'base64');
  const decision = evaluateOwnerApproval({
    publicKeyPem,
    payload: input.payload,
    signature,
    actionId: input.s2ActionId,
    expectedDigest: action.digest,
    now: input.now,
    ttlMs: ACTION_TTL_MS,
    usedSignatureHashes,
  });
  if (!decision.ok) return decision;
  usedSignatureHashes.add(decision.signatureHash);
  return { ok: true };
}
