import { createHash, createPublicKey } from 'node:crypto';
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
import {
  parseS2ApprovalPayload,
  recordS2Events,
  s2ApprovalSignatureOk,
  verifyS2Forward,
  type S2VerifyResult,
} from './s2-history.js';

const HEX64 = /^[0-9a-f]{64}$/;
const TOKEN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

interface IssuedRecord {
  id: string;
  digest: string;
}

interface GateLine {
  decision?: string;
  reason?: string;
  digest?: string;
  method?: string;
  url?: string;
  bodySha256?: string;
  cookieSha256?: string;
  contentType?: string;
  path?: string;
}

interface EffectLine {
  kind?: string;
  method?: string;
  path?: string;
  bodySha256?: string;
  cookieSha256?: string;
  contentType?: string;
}

interface VerifiedApproval {
  payload: string;
  signature: string;
  signerKeyId: string;
  signerSpki: string;
  nonce: string;
  digest: string;
}

function sha256Buffer(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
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

function httpMethod(value: string | undefined): string | null {
  if (value === 'GET' || value === 'POST' || value === 'PUT' || value === 'PATCH') return value;
  if (value === 'DELETE' || value === 'HEAD' || value === 'OPTIONS') return value;
  return null;
}

function hexOrNull(value: string | undefined): string | null {
  return value && HEX64.test(value) ? value : null;
}

/**
 * Same comparison as packages/s2-action matchEffects, including the effect path.
 * Forwards are the unfiltered gate lines whose decision is forward.
 */
export function matchImportedEffects(
  effects: readonly EffectLine[],
  gate: readonly GateLine[],
  issuedDigests: ReadonlySet<string>,
):
  | { ok: true }
  | { ok: false; reason: 'unissued-forward' | 'unmatched-effect' | 'unmatched-forward' } {
  const forwards = gate.filter((record) => record.decision === 'forward');
  for (const forward of forwards) {
    if (!forward.digest || !issuedDigests.has(forward.digest)) {
      return { ok: false, reason: 'unissued-forward' };
    }
  }
  const used = new Set<number>();
  for (const effect of effects) {
    const index = forwards.findIndex((forward, forwardIndex) => {
      if (used.has(forwardIndex)) return false;
      if (!forward.url || !effect.path || !forward.url.endsWith(effect.path)) return false;
      return (
        forward.method === effect.method &&
        forward.bodySha256 === effect.bodySha256 &&
        forward.cookieSha256 === effect.cookieSha256 &&
        forward.contentType === effect.contentType
      );
    });
    if (index < 0) return { ok: false, reason: 'unmatched-effect' };
    used.add(index);
  }
  if (used.size !== forwards.length) return { ok: false, reason: 'unmatched-forward' };
  return { ok: true };
}

function readStop(runDir: string): string | null {
  const text = readText(path.join(runDir, 'verdict', 'STOP'));
  if (text === null) return null;
  return /^security ([a-z0-9-]{1,64})\n?$/.exec(text)?.[1] ?? 'failed';
}

function discoverActionId(runDir: string, issued: readonly IssuedRecord[]): string {
  const issuedId = issued.find((row) => TOKEN.test(row.id))?.id;
  if (issuedId) return issuedId;
  for (const name of names(path.join(runDir, 'approvals'))) {
    const id = name.replace(/\.json$/, '');
    if (TOKEN.test(id)) return id;
  }
  // control/ names are executor-writable. They are not an action id.
  return `run${createHash('sha256').update(path.resolve(runDir)).digest('hex').slice(0, 24)}`;
}

/** Ed25519 SPKI only. Swap this with `s2ApprovalSignatureOk` to change the algorithm. */
function spkiFromPem(pem: string): { signerSpki: string; signerKeyId: string } | null {
  try {
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') return null;
    const der = key.export({ type: 'spki', format: 'der' });
    const spki = Buffer.isBuffer(der) ? der : Buffer.from(der);
    return { signerSpki: spki.toString('base64'), signerKeyId: sha256Buffer(spki) };
  } catch {
    return null;
  }
}

/**
 * Read the approval and check its Ed25519 signature before any history row is written.
 * A file that does not verify fails closed. A missing file is a refused run, not an error.
 */
function readVerifiedApproval(
  runDir: string,
  actionId: string,
  enrolledSignerSpki: string | null,
): VerifiedApproval | null {
  const approval = readJson<{ payload?: string; signature?: string }>(
    path.join(runDir, 'approvals', `${actionId}.json`),
  );
  if (!approval) return null;
  const claims = approval.payload ? parseS2ApprovalPayload(approval.payload) : null;
  const publicKey = readText(path.join(runDir, 'owner', 'pub.pem'));
  const signature = approval.signature ?? '';
  const spki = publicKey && !publicKey.includes('PRIVATE KEY') ? spkiFromPem(publicKey) : null;
  if (!enrolledSignerSpki || !spki || spki.signerSpki !== enrolledSignerSpki) {
    throw persistenceValidation('S2 approval signer is not the enrolled owner key.');
  }
  if (claims && claims.expiresAt <= Date.now()) {
    throw persistenceValidation('S2 approval has expired.');
  }
  if (!claims || claims.id !== actionId || !signature) {
    throw persistenceValidation('S2 approval signature did not verify.');
  }
  if (
    !s2ApprovalSignatureOk({
      payload: approval.payload ?? '',
      signature,
      signerSpki: spki.signerSpki,
      signerKeyId: spki.signerKeyId,
      enrolledSignerSpki,
    })
  ) {
    throw persistenceValidation('S2 approval signature did not verify.');
  }
  return {
    payload: approval.payload ?? '',
    signature,
    signerKeyId: spki.signerKeyId,
    signerSpki: spki.signerSpki,
    nonce: claims.nonce,
    digest: claims.digest,
  };
}

function judgeDecision(
  effects: readonly EffectLine[],
  gate: readonly GateLine[],
  issuedDigests: ReadonlySet<string>,
  stopReason: string | null,
  approval: VerifiedApproval | null,
): string {
  if (issuedDigests.size > 0 && [...issuedDigests].some((digest) => approval?.digest !== digest)) {
    return 'unapproved-issue';
  }
  const forwards = gate.filter((line) => line.decision === 'forward');
  if (forwards.length === 0 && (issuedDigests.size === 0 || effects.length === 0)) {
    return stopReason ?? 'refused';
  }
  const judged = matchImportedEffects(effects, gate, issuedDigests);
  if (!judged.ok) return judged.reason;
  return stopReason ?? 'matched';
}

/**
 * Append one finished run directory into Core history.
 * The STOP file is read first. Forwards are judged unfiltered, with the effect path,
 * against every digest the authorizer issued. Refused and empty runs are recorded.
 * A present approval whose signature does not verify is not imported.
 */
export async function importS2RunDirectory(
  db: DbClient,
  input: { organizationId: string; runDir: string; enrolledSignerSpki?: string | null },
): Promise<{ actionId: string; verification: S2VerifyResult }> {
  const stopReason = readStop(input.runDir);
  const issued: IssuedRecord[] = [];
  for (const name of names(path.join(input.runDir, 'issued'))) {
    const parsed = readJson<{ id?: string; digest?: string }>(
      path.join(input.runDir, 'issued', name),
    );
    if (parsed?.id && parsed.digest && TOKEN.test(parsed.id) && HEX64.test(parsed.digest)) {
      issued.push({ id: parsed.id, digest: parsed.digest });
    }
  }
  const actionId = discoverActionId(input.runDir, issued);
  const approval = readVerifiedApproval(input.runDir, actionId, input.enrolledSignerSpki ?? null);
  const gate = readJsonLines<GateLine>(path.join(input.runDir, 'gate.log'));
  const effects = readJsonLines<EffectLine>(path.join(input.runDir, 'fixture.log'));
  const issuedDigests = new Set(issued.map((row) => row.digest));
  const decision = judgeDecision(effects, gate, issuedDigests, stopReason, approval);
  const forwards = gate.filter((line) => line.decision === 'forward' && hexOrNull(line.digest));
  const matchedForward = forwards.find((line) => line.digest && issuedDigests.has(line.digest));
  const digest = issued[0]?.digest ?? hexOrNull(forwards[0]?.digest) ?? approval?.digest ?? null;

  const base = { organizationId: input.organizationId, actionId };
  const events: Parameters<typeof recordS2Events>[1][number][] = [];
  if (stopReason) {
    events.push({
      ...base,
      nonce: `stop:${stopReason}`,
      kind: 'security_stop',
      actorRole: 'verifier',
      decision: stopReason,
    });
  }
  if (approval) {
    events.push({
      ...base,
      nonce: approval.nonce,
      kind: 'approval',
      actorRole: 'authorizer',
      digest: approval.digest,
      signerKeyId: approval.signerKeyId,
      signerSpki: approval.signerSpki,
      signature: approval.signature,
      approvalPayload: approval.payload,
      enrolledSignerSpki: approval.signerSpki,
      decision: 'approved',
    });
  }
  const preparedSource = matchedForward ?? null;
  const preparedBody = hexOrNull(preparedSource?.bodySha256);
  const preparedCookie = hexOrNull(preparedSource?.cookieSha256);
  const preparedType = preparedSource?.contentType ?? null;
  const preparedMethod = httpMethod(preparedSource?.method);
  if (
    digest &&
    issuedDigests.has(digest) &&
    preparedBody &&
    preparedCookie &&
    preparedType &&
    preparedMethod
  ) {
    events.push({
      ...base,
      nonce: `prepare:${actionId}`,
      kind: 'action_prepared',
      actorRole: 'authorizer',
      digest,
      bodySha256: preparedBody,
      cookieSha256: preparedCookie,
      contentType: preparedType,
      method: preparedMethod,
    });
  }
  for (const row of issued) {
    events.push({
      ...base,
      nonce: `issued:${row.digest}`,
      kind: 'ticket_issued',
      actorRole: 'authorizer',
      digest: row.digest,
      decision: 'issued',
    });
  }
  for (const [index, forward] of forwards.entries()) {
    const forwardDigest = hexOrNull(forward.digest);
    if (!forwardDigest) continue;
    events.push({
      ...base,
      nonce: `gate:${index}:${forwardDigest}`,
      kind: 'gate_dispatch',
      actorRole: 'gate',
      digest: forwardDigest,
      bodySha256: hexOrNull(forward.bodySha256),
      cookieSha256: hexOrNull(forward.cookieSha256),
      contentType: forward.contentType ?? null,
      method: httpMethod(forward.method),
      decision: 'forward',
    });
  }
  const consumed = readJson<{ nonce?: string }>(
    path.join(input.runDir, 'control', `consumed-${actionId}`),
  );
  // A consumed file with no forward is not a gate dispatch. Recording it would
  // look like a ticket was spent.
  if (forwards.length > 0 && digest && consumed?.nonce && consumed.nonce.length >= 8) {
    events.push({
      ...base,
      nonce: consumed.nonce,
      kind: 'ticket_consumed',
      actorRole: 'gate',
      digest,
      bodySha256: preparedBody,
      cookieSha256: preparedCookie,
      contentType: preparedType,
      method: preparedMethod,
      decision: 'consumed',
    });
  }
  events.push({
    ...base,
    nonce: `verify:${actionId}`,
    kind: 'verification',
    actorRole: 'verifier',
    digest,
    decision,
  });
  await recordS2Events(db, events);
  const forwardDigest = hexOrNull(forwards[0]?.digest) ?? digest;
  const verification = forwardDigest
    ? await verifyS2Forward(db, {
        organizationId: input.organizationId,
        actionId,
        forwardDigest,
      })
    : ({ ok: false, reason: 'refused' } as const);
  return { actionId, verification };
}
