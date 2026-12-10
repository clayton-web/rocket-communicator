import { createPublicKey, verify } from 'node:crypto';

import type { DbClient } from '@aicaa/db';

import { productionOwnerPublicKeyPem } from '@/lib/core/production-owner-key';
import { confirmPreparedOwnerDigest } from '@/lib/core/s2-owner-store';
import { getDb } from '@/lib/db/server';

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

const P256_N = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
const P256_HALF_N = P256_N >> 1n;

function isP256PublicKey(publicKeyPem: string): boolean {
  try {
    const key = createPublicKey(publicKeyPem);
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  } catch {
    return false;
  }
}

function readLength(signature: Buffer, offset: number): { length: number; offset: number } | null {
  const first = signature[offset];
  if (first === undefined) return null;
  if ((first & 0x80) === 0) return { length: first, offset: offset + 1 };
  const count = first & 0x7f;
  if (count === 0 || count > 2 || offset + 1 + count > signature.length) return null;
  let length = 0;
  let cursor = offset + 1;
  for (let index = 0; index < count; index += 1) {
    const byte = signature[cursor];
    if (byte === undefined) return null;
    length = (length << 8) | byte;
    cursor += 1;
  }
  return { length, offset: cursor };
}

function readInteger(signature: Buffer, offset: number): { value: bigint; offset: number } | null {
  if (signature[offset] !== 0x02) return null;
  const length = readLength(signature, offset + 1);
  if (!length || length.length === 0 || length.offset + length.length > signature.length) {
    return null;
  }
  if ((signature[length.offset]! & 0x80) !== 0) return null;
  let value = 0n;
  for (let index = 0; index < length.length; index += 1) {
    const byte = signature[length.offset + index];
    if (byte === undefined) return null;
    value = (value << 8n) | BigInt(byte);
  }
  return { value, offset: length.offset + length.length };
}

function isLowS(signature: Buffer): boolean {
  if (signature.length < 8 || signature[0] !== 0x30) return false;
  const sequence = readLength(signature, 1);
  if (!sequence || sequence.offset + sequence.length !== signature.length) return false;
  const r = readInteger(signature, sequence.offset);
  if (!r) return false;
  const s = readInteger(signature, r.offset);
  if (!s || s.offset !== signature.length) return false;
  if (r.value <= 0n || s.value <= 0n || r.value >= P256_N || s.value >= P256_N) return false;
  return s.value <= P256_HALF_N;
}

function replayKey(actionId: string, approvalNonce: string): string {
  return `${actionId}\n${approvalNonce}`;
}

function evaluateOwnerApproval(input: {
  publicKeyPem: string;
  payload: string;
  signature: Buffer;
  actionId: string;
  expectedDigest: string;
  now: number;
  usedReplayKeys: ReadonlySet<string>;
}): { ok: true; replayKey: string } | { ok: false; reason: OwnerRejection } {
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.actionId) return { ok: false, reason: 'action-mismatch' };
  if (claims.digest !== input.expectedDigest) return { ok: false, reason: 'digest-mismatch' };
  if (!isP256PublicKey(input.publicKeyPem)) return { ok: false, reason: 'wrong-key' };
  if (!isLowS(input.signature)) return { ok: false, reason: 'bad-signature' };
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
  const key = replayKey(claims.id, claims.approvalNonce);
  if (input.usedReplayKeys.has(key)) return { ok: false, reason: 'replay' };
  return { ok: true, replayKey: key };
}

/**
 * In-process registry for a synthetic owner key and the prepared action it may sign.
 * Production verification does not read this key.
 */
interface PreparedAction {
  readonly digest: string;
}

let syntheticPublicKeyPem: string | null = null;
const prepared = new Map<string, PreparedAction>();
const usedReplayKeys = new Set<string>();

export function resetSyntheticOwnerEnrollment(): void {
  syntheticPublicKeyPem = null;
  prepared.clear();
  usedReplayKeys.clear();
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
  syntheticPublicKeyPem = input.publicKeyPem;
  prepared.set(input.actionId, { digest: input.digest });
}

export type DeliveredOwnerDecision =
  { ok: true } | { ok: false; reason: OwnerRejection | 'not-enrolled' };

function decideWithKey(
  keyPem: string | null,
  input: {
    s2ActionId: string;
    payload: string;
    signatureBase64: string;
    now: number;
  },
): DeliveredOwnerDecision {
  if (!keyPem) return { ok: false, reason: 'not-enrolled' };
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.s2ActionId) return { ok: false, reason: 'action-mismatch' };
  const action = prepared.get(input.s2ActionId);
  if (!action) return { ok: false, reason: 'digest-mismatch' };
  const signature = Buffer.from(input.signatureBase64, 'base64');
  const decision = evaluateOwnerApproval({
    publicKeyPem: keyPem,
    payload: input.payload,
    signature,
    actionId: input.s2ActionId,
    expectedDigest: action.digest,
    now: input.now,
    usedReplayKeys,
  });
  if (!decision.ok) return decision;
  usedReplayKeys.add(decision.replayKey);
  return { ok: true };
}

/** Test-only. A synthetic key cannot satisfy production verification. */
export function decideSyntheticOwnerApproval(input: {
  s2ActionId: string;
  payload: string;
  signatureBase64: string;
  now: number;
}): DeliveredOwnerDecision {
  return decideWithKey(syntheticPublicKeyPem, input);
}

/**
 * Test-only public key. Production ignores it, and the setter throws when NODE_ENV is production.
 * The confirm route never calls the setter.
 */
let testOwnerPublicKeyPem: string | null = null;

export function setOwnerGateTestPublicKey(pem: string | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The owner gate test key cannot be set in production.');
  }
  testOwnerPublicKeyPem = pem;
}

function verificationKeyPem(): string {
  if (process.env.NODE_ENV !== 'production' && testOwnerPublicKeyPem) {
    return testOwnerPublicKeyPem;
  }
  return productionOwnerPublicKeyPem();
}

function preliminaryOwnerDecision(input: {
  s2ActionId: string;
  payload: string;
  signatureBase64: string;
  now: number;
  publicKeyPem: string;
}): { ok: true; claims: ApprovalClaims } | { ok: false; reason: OwnerRejection } {
  const claims = parseApprovalPayload(input.payload);
  if (!claims) return { ok: false, reason: 'bad-signature' };
  if (claims.id !== input.s2ActionId) return { ok: false, reason: 'action-mismatch' };
  if (!isP256PublicKey(input.publicKeyPem)) return { ok: false, reason: 'wrong-key' };
  const signature = Buffer.from(input.signatureBase64, 'base64');
  if (!isLowS(signature)) return { ok: false, reason: 'bad-signature' };
  let verified = false;
  try {
    verified = verify(
      null,
      Buffer.from(input.payload),
      createPublicKey(input.publicKeyPem),
      signature,
    );
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }
  if (!verified) return { ok: false, reason: 'wrong-key' };
  return { ok: true, claims };
}

/**
 * Production owner approvals. The digest and the single-use nonce come from core_action_event.
 * The in-memory prepared map and replay set are not read here.
 */
export async function decideDeliveredOwnerApproval(
  input: {
    organizationId: string;
    s2ActionId: string;
    payload: string;
    signatureBase64: string;
    now: number;
    approvalId: string;
    actionHash: string;
  },
  db?: DbClient,
): Promise<DeliveredOwnerDecision> {
  const keyPem = verificationKeyPem();
  const preliminary = preliminaryOwnerDecision({ ...input, publicKeyPem: keyPem });
  if (!preliminary.ok) return preliminary;
  const database = db ?? (await getDb());
  const approval = await database.coreApproval.findFirst({
    where: { id: input.approvalId, organizationId: input.organizationId },
  });
  if (!approval || approval.actionHash !== input.actionHash) {
    return { ok: false, reason: 'action-mismatch' };
  }
  return confirmPreparedOwnerDigest(database, {
    organizationId: input.organizationId,
    actionId: input.s2ActionId,
    nonce: preliminary.claims.approvalNonce,
    digest: preliminary.claims.digest,
    cost: preliminary.claims.cost,
    expiresAt: preliminary.claims.expiresAt,
    payload: input.payload,
    signatureBase64: input.signatureBase64,
    publicKeyPem: keyPem,
    expectedRequestId: approval.requestId,
  });
}
