import { createHash, createPublicKey, verify } from 'node:crypto';

/**
 * Same canonical message and decision as packages/s2-action/src/owner-approval.ts.
 * Kept in this app so the confirm route does not import another package at build time.
 * ACTION_TTL_MS in packages/s2-action/src/ids.ts is 120_000.
 */
const OWNER_TTL_MS = 120_000;

type OwnerRejection =
  | 'bad-signature'
  | 'wrong-key'
  | 'replay'
  | 'expired'
  | 'ttl-exceeds-cap'
  | 'digest-mismatch'
  | 'action-mismatch';

interface ApprovalClaims {
  readonly id: string;
  readonly digest: string;
  readonly expiresAt: number;
  readonly cost: string;
  readonly approvalNonce: string;
}

function parseApprovalPayload(payload: string): ApprovalClaims | null {
  const lines = payload.split('\n');
  if (lines[0] !== 'S2-OWNER-V2' || lines.length < 7) return null;
  const expiresAt = Number(lines[3]);
  if (!Number.isInteger(expiresAt)) return null;
  if (!lines[1] || !lines[2] || !lines[4] || !lines[5]) return null;
  return {
    id: lines[1],
    digest: lines[2],
    expiresAt,
    cost: lines[4],
    approvalNonce: lines[5],
  };
}

function signatureHash(signature: Buffer): string {
  return createHash('sha256').update(signature).digest('hex');
}

function isAcceptableSignature(signature: Buffer): boolean {
  if (signature.length === 64) return true;
  return signature.length >= 8 && signature[0] === 0x30;
}

function evaluateOwnerApproval(input: {
  publicKeyPem: string;
  payload: string;
  signature: Buffer;
  actionId: string;
  expectedDigest: string;
  now: number;
  usedSignatureHashes: ReadonlySet<string>;
}): { ok: true; signatureHash: string } | { ok: false; reason: OwnerRejection } {
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.actionId) return { ok: false, reason: 'action-mismatch' };
  if (claims.digest !== input.expectedDigest) return { ok: false, reason: 'digest-mismatch' };
  if (!isAcceptableSignature(input.signature)) return { ok: false, reason: 'bad-signature' };
  let verified = false;
  try {
    verified = verify(
      null,
      Buffer.from(input.payload),
      createPublicKey(input.publicKeyPem),
      input.signature,
    );
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }
  if (!verified) return { ok: false, reason: 'wrong-key' };
  if (claims.expiresAt > input.now + OWNER_TTL_MS) return { ok: false, reason: 'ttl-exceeds-cap' };
  if (input.now > claims.expiresAt) return { ok: false, reason: 'expired' };
  const hash = signatureHash(input.signature);
  if (input.usedSignatureHashes.has(hash)) return { ok: false, reason: 'replay' };
  return { ok: true, signatureHash: hash };
}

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
    usedSignatureHashes,
  });
  if (!decision.ok) return decision;
  usedSignatureHashes.add(decision.signatureHash);
  return { ok: true };
}
