import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export function approvalPayload(digest: string, expiresAt: number, cost: string): string {
  return `S2-OWNER-V1\n${digest}\n${expiresAt}\n${cost}\n`;
}

export function signApproval(privateKeyPem: string, payload: string): Buffer {
  return sign(null, Buffer.from(payload), createPrivateKey(privateKeyPem));
}

export function verifyApproval(publicKeyPem: string, payload: string, signature: Buffer): boolean {
  return verify(null, Buffer.from(payload), createPublicKey(publicKeyPem), signature);
}
