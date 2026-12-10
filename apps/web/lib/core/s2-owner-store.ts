import { createHash, createPublicKey } from 'node:crypto';

import { PersistenceError, persistenceValidation, recordS2Event, type DbClient } from '@aicaa/db';

/**
 * Same 120s cap as ACTION_TTL_MS in packages/s2-action/src/ids.ts.
 * The deadline is the prepared row's recorded_at plus this cap. There is no expiry column.
 */
export const PREPARED_OWNER_TTL_MS = 120_000;

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32,128}$/;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export interface PreparedOwnerCopy {
  readonly actionId: string;
  readonly method: string;
  readonly url: string;
  readonly host: string;
  readonly bodySha256: string;
  readonly contentType: string;
  readonly cookieSha256: string;
  readonly cost: string;
  readonly digest: string;
  readonly expiresAtEpochMs: number;
  readonly nonce: string;
}

export interface PrepareOwnerActionInput {
  readonly organizationId: string;
  readonly requestId: string;
  readonly actionId: string;
  readonly nonce: string;
  readonly method: string;
  readonly url: string;
  readonly host: string;
  readonly bodySha256: string;
  readonly contentType: string;
  readonly cookieSha256: string;
  readonly cost: string;
}

interface PreparedMeta {
  readonly v: 1;
  readonly url: string;
  readonly host: string;
  readonly cost: string;
  readonly nonce: string;
  readonly requestId: string;
}

interface PreparedRow {
  readonly actionId: string;
  readonly method: string | null;
  readonly bodySha256: string | null;
  readonly contentType: string | null;
  readonly cookieSha256: string | null;
  readonly digest: string | null;
  readonly approvalPayload: string | null;
  readonly nonceSha256: string;
  readonly recordedAt: Date;
  readonly organizationId: string;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Same bytes as actionDigestFromHashes. The web build does not import that package. */
export function preparedActionDigest(input: {
  readonly method: string;
  readonly url: string;
  readonly host: string;
  readonly bodySha256: string;
  readonly contentType: string;
  readonly cookieSha256: string;
}): string {
  return sha256(
    [
      'S2-ACTION-V2',
      input.method,
      input.url,
      input.host,
      input.bodySha256,
      input.contentType.trim(),
      input.cookieSha256,
    ].join('\n'),
  );
}

function hostFromUrl(url: string): string {
  return new URL(url).host;
}

function metaOf(row: PreparedRow): PreparedMeta | null {
  if (!row.approvalPayload) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.approvalPayload) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  if (
    record.v !== 1 ||
    typeof record.url !== 'string' ||
    typeof record.host !== 'string' ||
    typeof record.cost !== 'string' ||
    typeof record.nonce !== 'string' ||
    typeof record.requestId !== 'string'
  ) {
    return null;
  }
  return {
    v: 1,
    url: record.url,
    host: record.host,
    cost: record.cost,
    nonce: record.nonce,
    requestId: record.requestId,
  };
}

function copyFromRow(row: PreparedRow): PreparedOwnerCopy | null {
  const meta = metaOf(row);
  if (!meta || !row.method || !row.bodySha256 || !row.contentType || !row.cookieSha256) {
    return null;
  }
  if (!row.digest || sha256(meta.nonce) !== row.nonceSha256) return null;
  let host = '';
  try {
    host = hostFromUrl(meta.url);
  } catch {
    return null;
  }
  if (host !== meta.host) return null;
  const digest = preparedActionDigest({
    method: row.method,
    url: meta.url,
    host,
    bodySha256: row.bodySha256,
    contentType: row.contentType,
    cookieSha256: row.cookieSha256,
  });
  if (digest !== row.digest) return null;
  return {
    actionId: row.actionId,
    method: row.method,
    url: meta.url,
    host,
    bodySha256: row.bodySha256,
    contentType: row.contentType,
    cookieSha256: row.cookieSha256,
    cost: meta.cost,
    digest,
    expiresAtEpochMs: row.recordedAt.getTime() + PREPARED_OWNER_TTL_MS,
    nonce: meta.nonce,
  };
}

function assertPrepareInput(input: PrepareOwnerActionInput): void {
  if (!TOKEN.test(input.organizationId)) {
    throw persistenceValidation('S2 organization id is not a bounded token.');
  }
  if (!TOKEN.test(input.requestId) || !TOKEN.test(input.actionId)) {
    throw persistenceValidation('S2 prepared action id is not a bounded token.');
  }
  if (!NONCE.test(input.nonce)) {
    throw persistenceValidation('S2 approval nonce is not a bounded hex nonce.');
  }
  if (!METHODS.has(input.method)) {
    throw persistenceValidation('S2 method is not an HTTP method.');
  }
  if (!HEX64.test(input.bodySha256) || !HEX64.test(input.cookieSha256)) {
    throw persistenceValidation('S2 prepared hashes must be sha256 hex digests.');
  }
  if (input.cost.length === 0 || input.cost.length > 32 || /[\r\n]/.test(input.cost)) {
    throw persistenceValidation('S2 cost is not a single bounded line.');
  }
  let host = '';
  try {
    host = hostFromUrl(input.url);
  } catch {
    throw persistenceValidation('S2 prepared URL is not a URL.');
  }
  if (host !== input.host || input.url.length > 1500) {
    throw persistenceValidation('S2 prepared host does not match the URL.');
  }
}

/**
 * Persist the prepared digest as an action_prepared event.
 * The raw nonce is kept only in approval_payload so the phone can sign it after a restart.
 * nonce_sha256 is sha256 of that nonce, the same hash the history table uses.
 */
export async function prepareS2OwnerAction(
  db: DbClient,
  input: PrepareOwnerActionInput,
): Promise<PreparedOwnerCopy> {
  assertPrepareInput(input);
  const digest = preparedActionDigest(input);
  const approvalPayload = JSON.stringify({
    v: 1,
    url: input.url,
    host: input.host,
    cost: input.cost,
    nonce: input.nonce,
    requestId: input.requestId,
  });
  await recordS2Event(db, {
    organizationId: input.organizationId,
    actionId: input.actionId,
    nonce: input.nonce,
    kind: 'action_prepared',
    actorRole: 'authorizer',
    digest,
    bodySha256: input.bodySha256,
    cookieSha256: input.cookieSha256,
    contentType: input.contentType.trim(),
    method: input.method,
    approvalPayload,
    decision: input.requestId,
  });
  const copy = await loadPreparedOwnerCopy(db, input.organizationId, input.requestId);
  if (!copy || copy.actionId !== input.actionId || copy.nonce !== input.nonce) {
    throw persistenceValidation('S2 prepared action was not readable after insert.');
  }
  return copy;
}

/** The prepared copy for one core request, scoped to the organization. */
export async function loadPreparedOwnerCopy(
  db: DbClient,
  organizationId: string,
  requestId: string,
): Promise<PreparedOwnerCopy | null> {
  if (!TOKEN.test(organizationId) || !TOKEN.test(requestId)) return null;
  const row = await db.coreActionEvent.findFirst({
    where: { organizationId, kind: 'action_prepared', decision: requestId },
    orderBy: { recordedAt: 'desc' },
  });
  return row ? copyFromRow(row) : null;
}

async function loadPreparedByNonce(
  db: DbClient,
  organizationId: string,
  actionId: string,
  nonce: string,
): Promise<PreparedOwnerCopy | null> {
  const row = await db.coreActionEvent.findFirst({
    where: {
      organizationId,
      actionId,
      nonceSha256: sha256(nonce),
      kind: 'action_prepared',
    },
  });
  const copy = row ? copyFromRow(row) : null;
  if (!copy || copy.nonce !== nonce) return null;
  return copy;
}

export type PreparedConfirmResult =
  | { ok: true }
  | { ok: false; reason: 'replay' | 'expired' | 'ttl-exceeds-cap' | 'digest-mismatch' };

function spkiFields(publicKeyPem: string): { signerSpki: string; signerKeyId: string } {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  const bytes = Buffer.isBuffer(der) ? der : Buffer.from(der);
  return {
    signerSpki: bytes.toString('base64'),
    signerKeyId: createHash('sha256').update(bytes).digest('hex'),
  };
}

/**
 * Check the prepared row, then insert the approval under the history unique key.
 * A concurrent duplicate insert returns replay. The in-memory replay set is not consulted.
 */
export async function confirmPreparedOwnerDigest(
  db: DbClient,
  input: {
    readonly organizationId: string;
    readonly actionId: string;
    readonly nonce: string;
    readonly digest: string;
    readonly cost: string;
    readonly expiresAt: number;
    readonly payload: string;
    readonly signatureBase64: string;
    readonly publicKeyPem: string;
    readonly now: number;
  },
): Promise<PreparedConfirmResult> {
  const prepared = await loadPreparedByNonce(db, input.organizationId, input.actionId, input.nonce);
  if (!prepared || prepared.digest !== input.digest || prepared.cost !== input.cost) {
    return { ok: false, reason: 'digest-mismatch' };
  }
  if (input.now > prepared.expiresAtEpochMs) return { ok: false, reason: 'expired' };
  if (input.expiresAt !== prepared.expiresAtEpochMs) {
    return {
      ok: false,
      reason: input.expiresAt > prepared.expiresAtEpochMs ? 'ttl-exceeds-cap' : 'digest-mismatch',
    };
  }
  const key = spkiFields(input.publicKeyPem);
  try {
    const recorded = await recordS2Event(db, {
      organizationId: input.organizationId,
      actionId: input.actionId,
      nonce: input.nonce,
      kind: 'approval',
      actorRole: 'authorizer',
      digest: prepared.digest,
      approvalPayload: input.payload,
      signature: input.signatureBase64,
      signerSpki: key.signerSpki,
      signerKeyId: key.signerKeyId,
      enrolledSignerSpki: key.signerSpki,
      decision: 'approved',
      approvalTime: prepared.expiresAtEpochMs - PREPARED_OWNER_TTL_MS,
    });
    if (!recorded.created) return { ok: false, reason: 'replay' };
  } catch (error) {
    if (error instanceof PersistenceError && error.code === 'IDEMPOTENCY_KEY_CONFLICT') {
      return { ok: false, reason: 'replay' };
    }
    throw error;
  }
  return { ok: true };
}
