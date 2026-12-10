import { createPublicKey } from 'node:crypto';

import { isActionId } from './ids.js';

/** secp256r1 order. A signature is low-S when s is in [1, n/2]. */
const P256_N = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
const P256_HALF_N = P256_N >> 1n;

export function isP256PublicKey(publicKeyPem: string): boolean {
  try {
    const key = createPublicKey(publicKeyPem);
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  } catch {
    return false;
  }
}

export function replayKey(actionId: string, approvalNonce: string): string {
  return `${actionId}\n${approvalNonce}`;
}

/** Owner approval nonces are 32 to 128 lowercase hex characters. */
export const APPROVAL_NONCE_PATTERN = /^[0-9a-f]{32,128}$/;

/** Filename for the on-disk single-use record. Not a hash of the signature. */
export function replayFileName(actionId: string, approvalNonce: string): string | null {
  if (!isActionId(actionId)) return null;
  if (!APPROVAL_NONCE_PATTERN.test(approvalNonce)) return null;
  return `${actionId}.${approvalNonce}`;
}

interface EcdsaRs {
  readonly r: bigint;
  readonly s: bigint;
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
  if (!length || length.length === 0 || length.offset + length.length > signature.length)
    return null;
  let value = 0n;
  for (let index = 0; index < length.length; index += 1) {
    const byte = signature[length.offset + index];
    if (byte === undefined) return null;
    value = (value << 8n) | BigInt(byte);
  }
  if (signature[length.offset]! & 0x80) return null;
  return { value, offset: length.offset + length.length };
}

export function parseDerEcdsa(signature: Buffer): EcdsaRs | null {
  if (signature.length < 8 || signature[0] !== 0x30) return null;
  const sequence = readLength(signature, 1);
  if (!sequence || sequence.offset + sequence.length !== signature.length) return null;
  const r = readInteger(signature, sequence.offset);
  if (!r) return null;
  const s = readInteger(signature, r.offset);
  if (!s || s.offset !== signature.length) return null;
  if (r.value <= 0n || s.value <= 0n || r.value >= P256_N || s.value >= P256_N) return null;
  return { r: r.value, s: s.value };
}

function encodeInteger(value: bigint): Buffer {
  let hex = value.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  let body = Buffer.from(hex, 'hex');
  if (body.length === 0) body = Buffer.from([0]);
  if ((body[0]! & 0x80) !== 0) body = Buffer.concat([Buffer.from([0]), body]);
  if (body.length > 127) return Buffer.alloc(0);
  return Buffer.concat([Buffer.from([0x02, body.length]), body]);
}

export function encodeDerEcdsa(r: bigint, s: bigint): Buffer {
  const body = Buffer.concat([encodeInteger(r), encodeInteger(s)]);
  if (body.length === 0 || body.length > 127) return Buffer.alloc(0);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

export function isLowS(signature: Buffer): boolean {
  const parsed = parseDerEcdsa(signature);
  return parsed !== null && parsed.s <= P256_HALF_N;
}

export function normalizeLowS(signature: Buffer): Buffer {
  const parsed = parseDerEcdsa(signature);
  if (!parsed || parsed.s <= P256_HALF_N) return signature;
  return encodeDerEcdsa(parsed.r, P256_N - parsed.s);
}

export function flipEcdsaS(signature: Buffer): Buffer | null {
  const parsed = parseDerEcdsa(signature);
  if (!parsed) return null;
  const flipped = encodeDerEcdsa(parsed.r, P256_N - parsed.s);
  return flipped.length === 0 ? null : flipped;
}
