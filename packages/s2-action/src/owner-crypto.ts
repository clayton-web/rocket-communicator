import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { APPROVAL_NONCE_PATTERN, isP256PublicKey, normalizeLowS } from './owner-signature.js';

export interface ApprovalClaims {
  readonly id: string;
  readonly digest: string;
  readonly expiresAt: number;
  readonly cost: string;
  readonly approvalNonce: string;
}

/** The signed message. The action id and an owner-chosen nonce make it single-use. */
export function approvalPayload(claims: ApprovalClaims): string {
  return [
    'S2-OWNER-V2',
    claims.id,
    claims.digest,
    String(claims.expiresAt),
    claims.cost,
    claims.approvalNonce,
    '',
  ].join('\n');
}

export function parseApprovalPayload(payload: string): ApprovalClaims | null {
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

export function signApproval(privateKeyPem: string, payload: string): Buffer {
  const key = createPrivateKey(privateKeyPem);
  const raw = sign(null, Buffer.from(payload), key);
  return key.asymmetricKeyType === 'ec' ? normalizeLowS(raw) : raw;
}

export function verifyApproval(publicKeyPem: string, payload: string, signature: Buffer): boolean {
  return verify(null, Buffer.from(payload), createPublicKey(publicKeyPem), signature);
}

/** Signed owner action that may clear a graceful stop. It does not clear one by itself. */
export function gracefulResumePayload(workerId: string, expiresAt: number, nonce: string): string {
  return ['S2-RESUME-V1', workerId, String(expiresAt), nonce, ''].join('\n');
}

export function authorizeGracefulResume(input: {
  readonly payload: string;
  readonly signature: Buffer;
  readonly publicKeyPem: string;
  readonly workerId: string;
  readonly now: number;
}): { ok: true } | { ok: false; reason: 'payload' | 'expired' | 'nonce' | 'key' | 'signature' } {
  if (!isP256PublicKey(input.publicKeyPem)) return { ok: false, reason: 'key' };
  const lines = input.payload.split('\n');
  if (lines[0] !== 'S2-RESUME-V1' || lines[1] !== input.workerId || lines.length < 5) {
    return { ok: false, reason: 'payload' };
  }
  const expiresAt = Number(lines[2]);
  if (!Number.isInteger(expiresAt) || expiresAt < input.now)
    return { ok: false, reason: 'expired' };
  if (!lines[3] || !APPROVAL_NONCE_PATTERN.test(lines[3])) return { ok: false, reason: 'nonce' };
  if (!verifyApproval(input.publicKeyPem, input.payload, input.signature)) {
    return { ok: false, reason: 'signature' };
  }
  return { ok: true };
}
