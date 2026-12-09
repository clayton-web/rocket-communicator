import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import path from 'node:path';

import type { DbClient } from '../client/create-prisma-client.js';
import { persistenceValidation } from '../errors/persistence-errors.js';
import { recordS2Event, verifyS2Forward, type S2VerifyResult } from './s2-history.js';

const HEX64 = /^[0-9a-f]{64}$/;

interface IssuedRecord {
  id: string;
  digest: string;
}

interface GateLine {
  decision?: string;
  reason?: string;
  digest?: string;
  method?: string;
  bodySha256?: string;
  cookieSha256?: string;
  contentType?: string;
}

interface EffectLine {
  method?: string;
  path?: string;
  bodySha256?: string;
  cookieSha256?: string;
  contentType?: string;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Read a regular file and refuse a symlink. Returns null when the path is absent. */
function readText(full: string): string | null {
  let fd: number | null = null;
  try {
    if (!lstatSync(full).isFile()) return null;
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 1024 * 1024) return null;
    return readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function readJson<T>(full: string): T | null {
  const text = readText(full);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function readJsonLines<T>(full: string): T[] {
  const text = readText(full);
  if (!text) return [];
  const rows: T[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      // skip a torn line
    }
  }
  return rows;
}

function names(dir: string): string[] {
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function parseApproval(payload: string): { id: string; digest: string; nonce: string } | null {
  const lines = payload.split('\n');
  if (lines[0] !== 'S2-OWNER-V2' || lines.length < 7) return null;
  const id = lines[1] ?? '';
  const digest = lines[2] ?? '';
  const nonce = lines[5] ?? '';
  if (!id || !HEX64.test(digest) || nonce.length < 8) return null;
  return { id, digest, nonce };
}

function httpMethod(value: string | undefined): string | null {
  if (value === 'GET' || value === 'POST' || value === 'PUT' || value === 'PATCH') return value;
  if (value === 'DELETE' || value === 'HEAD' || value === 'OPTIONS') return value;
  return null;
}

function judgeRun(
  effects: readonly EffectLine[],
  forwards: readonly GateLine[],
  issuedDigest: string,
): 'matched' | 'unissued-forward' | 'unmatched-effect' {
  if (forwards.some((line) => line.digest !== issuedDigest)) return 'unissued-forward';
  const used = new Set<number>();
  for (const effect of effects) {
    const index = forwards.findIndex((forward, forwardIndex) => {
      if (used.has(forwardIndex)) return false;
      return (
        forward.method === effect.method &&
        forward.bodySha256 === effect.bodySha256 &&
        forward.cookieSha256 === effect.cookieSha256 &&
        forward.contentType === effect.contentType
      );
    });
    if (index < 0) return 'unmatched-effect';
    used.add(index);
  }
  if (used.size !== forwards.length) return 'unmatched-effect';
  return 'matched';
}

/**
 * Append one finished run directory into Core history.
 * Reads the authorizer's issued record, the approval signature, and hash fields.
 * Does not read actions/, inbox/, executor/, private keys, or raw bodies.
 */
export async function importS2RunDirectory(
  db: DbClient,
  input: { organizationId: string; runDir: string },
): Promise<{ actionId: string; verification: S2VerifyResult }> {
  const issuedDir = path.join(input.runDir, 'issued');
  const issued: IssuedRecord[] = [];
  for (const name of names(issuedDir)) {
    const parsed = readJson<{ id?: string; digest?: string }>(path.join(issuedDir, name));
    if (parsed?.id && parsed.digest && HEX64.test(parsed.digest)) {
      issued.push({ id: parsed.id, digest: parsed.digest });
    }
  }
  if (issued.length !== 1 || !issued[0]) {
    throw persistenceValidation('S2 run import expects one authorizer issued record.');
  }
  const actionId = issued[0].id;
  const digest = issued[0].digest;
  const approval = readJson<{ payload?: string; signature?: string }>(
    path.join(input.runDir, 'approvals', `${actionId}.json`),
  );
  const claims = approval?.payload ? parseApproval(approval.payload) : null;
  if (!claims || claims.id !== actionId || claims.digest !== digest) {
    throw persistenceValidation('S2 run import could not read the authorizer approval.');
  }
  const signature = approval?.signature ?? '';
  const publicKey = readText(path.join(input.runDir, 'owner', 'pub.pem'));
  if (!publicKey || publicKey.includes('PRIVATE KEY')) {
    throw persistenceValidation('S2 run import requires the owner public key.');
  }
  const signerKeyId = sha256(publicKey);
  const consumed = readJson<{ nonce?: string }>(
    path.join(input.runDir, 'control', `consumed-${actionId}`),
  );
  const dispatchNonce = consumed?.nonce ?? '';
  const gate = readJsonLines<GateLine>(path.join(input.runDir, 'gate.log'));
  const forwards = gate.filter((line) => line.decision === 'forward' && line.digest === digest);
  const forward = forwards[0];
  const method = httpMethod(forward?.method);
  const contentType = forward?.contentType ?? null;
  const bodySha256 =
    forward?.bodySha256 && HEX64.test(forward.bodySha256) ? forward.bodySha256 : null;
  const cookieSha256 =
    forward?.cookieSha256 && HEX64.test(forward.cookieSha256) ? forward.cookieSha256 : null;
  if (!method || !contentType || !bodySha256 || !cookieSha256) {
    throw persistenceValidation('S2 run import requires prepared digest fields from the gate log.');
  }

  const prepared = {
    organizationId: input.organizationId,
    actionId,
    digest,
    bodySha256,
    cookieSha256,
    contentType,
    method,
  };
  await recordS2Event(db, {
    ...prepared,
    nonce: `prepare:${actionId}`,
    kind: 'action_prepared',
    actorRole: 'authorizer',
  });
  await recordS2Event(db, {
    organizationId: input.organizationId,
    actionId,
    nonce: claims.nonce,
    kind: 'approval',
    actorRole: 'authorizer',
    digest,
    signerKeyId,
    signature,
    decision: 'approved',
  });
  await recordS2Event(db, {
    organizationId: input.organizationId,
    actionId,
    nonce: claims.nonce,
    kind: 'ticket_issued',
    actorRole: 'authorizer',
    digest,
    decision: 'issued',
  });
  if (dispatchNonce.length >= 8) {
    await recordS2Event(db, {
      ...prepared,
      nonce: dispatchNonce,
      kind: 'ticket_consumed',
      actorRole: 'gate',
      decision: 'consumed',
    });
    await recordS2Event(db, {
      ...prepared,
      nonce: dispatchNonce,
      kind: 'gate_dispatch',
      actorRole: 'gate',
      decision: 'forward',
    });
  }

  const effects = readJsonLines<EffectLine>(path.join(input.runDir, 'fixture.log'));
  const verdict = judgeRun(effects, forwards, digest);
  await recordS2Event(db, {
    organizationId: input.organizationId,
    actionId,
    nonce: `verify:${actionId}`,
    kind: 'verification',
    actorRole: 'verifier',
    digest,
    decision: verdict,
  });
  const stop = readText(path.join(input.runDir, 'verdict', 'STOP'));
  if (stop) {
    const reason = /^security ([a-z0-9-]{1,64})\n?$/.exec(stop)?.[1];
    if (!reason) throw persistenceValidation('S2 security stop reason is not a token.');
    await recordS2Event(db, {
      organizationId: input.organizationId,
      actionId,
      nonce: `stop:${reason}`,
      kind: 'security_stop',
      actorRole: 'verifier',
      decision: reason,
    });
  }
  const verification = await verifyS2Forward(db, {
    organizationId: input.organizationId,
    actionId,
    forwardDigest: digest,
  });
  return { actionId, verification };
}
