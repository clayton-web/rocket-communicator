import { createHash, createPublicKey } from 'node:crypto';

import type { DbClient, DbTransaction } from '@aicaa/db';

type OwnerDb = DbClient | DbTransaction;

import { loadCoreIndex } from '@/lib/core/core-db';
import { loadDbRuntime } from '@/lib/db/runtime-db';

const SENSITIVE_PARAMS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'secret',
  'password',
  'passwd',
  'credential',
  'jwt',
  'session',
  'sig',
  'code',
  'auth_token',
  'auth_code',
  'authorization_code',
  'signature',
  'key',
  'sessionid',
  'session_id',
  'otp',
  'bearer',
  'pwd',
  'password1',
  'aws_access_key_id',
  'jsessionid',
  'sid',
]);

/** Suffixes that mark a prefixed credential name. `code` stays exact so zip_code is a field. */
const PREFIXED_PARAMS = [
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'secret',
  'password',
  'passwd',
  'credential',
  'jwt',
  'session',
  'auth_token',
  'auth_code',
  'signature',
  'key',
] as const;

/** Map '+' to a space, decode, then trim. Split camelCase, then lowercase. */
function normalizeParamName(name: string): string {
  let decoded = name.replace(/\+/g, ' ');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep the plus-mapped text when the escape is incomplete.
  }
  const bare = decoded.replace(/\[\]/g, '').trim();
  const camel = bare
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
  return camel.toLowerCase().replace(/-/g, '_').replace(/_+/g, '_');
}

function namesFromQuery(query: string): string[] {
  const raw = query.startsWith('?') ? query.slice(1) : query;
  if (raw.length === 0) return [];
  const names: string[] = [];
  for (const part of raw.split(/[&;]/)) {
    if (part.length === 0) continue;
    const eq = part.indexOf('=');
    const name = eq === -1 ? part : part.slice(0, eq);
    if (name.length > 0) names.push(name);
  }
  return names;
}

/** Hyphenated, x-prefixed, and auth_-prefixed credential parameter names. */
export function isCredentialParam(name: string): boolean {
  const normalized = normalizeParamName(name);
  if (SENSITIVE_PARAMS.has(normalized)) return true;
  const stripped = normalized.replace(/^(?:x_)+/, '');
  if (stripped !== normalized && SENSITIVE_PARAMS.has(stripped)) return true;
  return PREFIXED_PARAMS.some((base) => normalized.endsWith(`_${base}`));
}

function namesCarryCredential(names: Iterable<string>): boolean {
  for (const name of names) {
    if (isCredentialParam(name)) return true;
  }
  return false;
}

function fragmentCarriesCredential(fragment: string): boolean {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (raw.length === 0) return false;
  const queries: string[] = [];
  const queryAt = raw.indexOf('?');
  if (queryAt >= 0) queries.push(raw.slice(queryAt + 1));
  const bang = raw.indexOf('!');
  if (bang >= 0) queries.push(raw.slice(bang + 1));
  if (raw.includes('=')) queries.push(raw);
  for (const query of queries) {
    if (namesCarryCredential(namesFromQuery(query))) return true;
  }
  if (!raw.includes('=') && !raw.includes('?') && !raw.includes('!')) {
    return isCredentialParam(raw);
  }
  return false;
}

function pathCarriesCredential(pathname: string): boolean {
  for (const segment of pathname.split('/')) {
    const semi = segment.indexOf(';');
    if (semi === -1) continue;
    if (namesCarryCredential(namesFromQuery(segment.slice(semi + 1).replace(/;/g, '&')))) {
      return true;
    }
  }
  return false;
}

/** Reject userinfo, query tokens, and token fragments. */
export function actionUrlProblem(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'S2 prepared URL is not a URL.';
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return 'S2 prepared URL must not carry userinfo.';
  }
  const query = parsed.search.startsWith('?') ? parsed.search.slice(1) : parsed.search;
  if (namesCarryCredential(namesFromQuery(query)) || pathCarriesCredential(parsed.pathname)) {
    return 'S2 prepared URL must not carry a query token.';
  }
  if (fragmentCarriesCredential(parsed.hash)) {
    return 'S2 prepared URL must not carry a fragment token.';
  }
  return null;
}

export async function rejectOwnerPreparation(message: string): Promise<never> {
  const { persistenceValidation } = await ownerHistory();
  throw persistenceValidation(message);
}

async function ownerHistory() {
  // Classification stays on the traced runtime. recordS2Event stays on the full database
  // index, the same dynamic import the core path uses, so the slim runtime does not pull
  // the S2 package into the lambda layout.
  const runtime = await loadDbRuntime();
  const index = await loadCoreIndex();
  if (
    typeof runtime.persistenceValidation !== 'function' ||
    typeof runtime.isPersistenceError !== 'function' ||
    typeof index.recordS2Event !== 'function'
  ) {
    throw new Error('Owner history runtime is not configured.');
  }
  return {
    persistenceValidation: runtime.persistenceValidation,
    isPersistenceError: runtime.isPersistenceError,
    recordS2Event: index.recordS2Event,
  };
}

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
  readonly requestId: string;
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
  /** sha256 of the intended operation. Required. A payload digest does not change it. */
  readonly operationKey: string;
  /** Attribution only. Duplicate protection ignores the slot. */
  readonly slotId?: string;
}

interface PrepareOptions {
  /** Test-only. Production rejects a caller clock. */
  readonly allowTestClock?: boolean;
  readonly recordedAt?: Date;
  /** Insert on a transaction the caller already holds. */
  readonly join?: boolean;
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
    requestId: meta.requestId,
  };
}

async function assertPrepareInput(input: PrepareOwnerActionInput): Promise<void> {
  const { persistenceValidation } = await ownerHistory();
  const reject = (message: string): never => {
    throw persistenceValidation(message);
  };
  if (!TOKEN.test(input.organizationId)) reject('S2 organization id is not a bounded token.');
  if (!TOKEN.test(input.requestId) || !TOKEN.test(input.actionId)) {
    reject('S2 prepared action id is not a bounded token.');
  }
  if (!NONCE.test(input.nonce)) reject('S2 approval nonce is not a bounded hex nonce.');
  if (!METHODS.has(input.method)) reject('S2 method is not an HTTP method.');
  if (!HEX64.test(input.bodySha256) || !HEX64.test(input.cookieSha256)) {
    reject('S2 prepared hashes must be sha256 hex digests.');
  }
  if (input.cost.length === 0 || input.cost.length > 32 || /[\r\n]/.test(input.cost)) {
    reject('S2 cost is not a single bounded line.');
  }
  if (!HEX64.test(input.operationKey)) {
    reject('S2 operation key must be a sha256 hex digest.');
  }
  if (input.slotId !== undefined && !TOKEN.test(input.slotId)) {
    reject('S2 slot id is not a bounded token.');
  }
  const urlProblem = actionUrlProblem(input.url);
  if (urlProblem) reject(urlProblem);
  if (hostFromUrl(input.url) !== input.host || input.url.length > 1500) {
    reject('S2 prepared host does not match the URL.');
  }
}

/**
 * Persist the prepared digest as an action_prepared event.
 * The raw nonce is kept only in approval_payload so the phone can sign it after a restart.
 * nonce_sha256 is sha256 of that nonce, the same hash the history table uses.
 */
export async function prepareS2OwnerAction(
  db: OwnerDb,
  input: PrepareOwnerActionInput,
  options?: PrepareOptions,
): Promise<PreparedOwnerCopy> {
  await assertPrepareInput(input);
  const { recordS2Event, persistenceValidation } = await ownerHistory();
  const digest = preparedActionDigest(input);
  const approvalPayload = JSON.stringify({
    v: 1,
    url: input.url,
    host: input.host,
    cost: input.cost,
    nonce: input.nonce,
    requestId: input.requestId,
    operationKey: input.operationKey,
    ...(input.slotId ? { slotId: input.slotId } : {}),
  });
  const event = {
    organizationId: input.organizationId,
    actionId: input.actionId,
    nonce: input.nonce,
    kind: 'action_prepared' as const,
    actorRole: 'authorizer' as const,
    digest,
    bodySha256: input.bodySha256,
    cookieSha256: input.cookieSha256,
    contentType: input.contentType.trim(),
    method: input.method,
    approvalPayload,
    decision: input.requestId,
    ...(options?.allowTestClock ? { allowTestClock: true, recordedAt: options.recordedAt } : {}),
  };
  if (options?.join) {
    const { recordS2EventInTransaction } = await loadCoreIndex();
    await recordS2EventInTransaction(db as DbTransaction, event);
  } else if ('$connect' in db) {
    await recordS2Event(db, event);
  } else {
    throw new Error('S2 prepared action needs a database client.');
  }
  const copy = await loadPreparedOwnerCopy(db, input.organizationId, input.requestId);
  if (!copy || copy.actionId !== input.actionId || copy.nonce !== input.nonce) {
    throw persistenceValidation('S2 prepared action was not readable after insert.');
  }
  return copy;
}

/**
 * Test-only clock. The caller must set S2_TEST_CLOCK=1. This function does not.
 * Production refuses a caller clock even when that flag is set. The rocket_runner
 * role still overwrites recorded_at with the database clock.
 */
export async function prepareS2OwnerActionAtClock(
  db: DbClient,
  input: PrepareOwnerActionInput,
  recordedAt: Date,
): Promise<PreparedOwnerCopy> {
  return prepareS2OwnerAction(db, input, { allowTestClock: true, recordedAt });
}

/** The prepared copy for one core request, scoped to the organization. */
export async function loadPreparedOwnerCopy(
  db: OwnerDb,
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
  db: OwnerDb,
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
  | {
      ok: false;
      reason: 'replay' | 'expired' | 'ttl-exceeds-cap' | 'digest-mismatch' | 'action-mismatch';
    };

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
 * Expiry is a predicate on the insert statement, using the database clock, so a ticket
 * cannot be accepted in the gap between a read and the insert. If confirmTurn fails
 * after this insert commits, the nonce stays consumed and the owner re-signs.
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
    readonly expectedRequestId: string;
  },
): Promise<PreparedConfirmResult> {
  const prepared = await loadPreparedByNonce(db, input.organizationId, input.actionId, input.nonce);
  if (!prepared || prepared.digest !== input.digest || prepared.cost !== input.cost) {
    return { ok: false, reason: 'digest-mismatch' };
  }
  if (prepared.requestId !== input.expectedRequestId) {
    return { ok: false, reason: 'action-mismatch' };
  }
  const deadline = prepared.expiresAtEpochMs;
  if (input.expiresAt !== deadline) {
    return {
      ok: false,
      reason: input.expiresAt > deadline ? 'ttl-exceeds-cap' : 'digest-mismatch',
    };
  }
  const key = spkiFields(input.publicKeyPem);
  const { recordS2Event, isPersistenceError } = await ownerHistory();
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
      // Equality with the signed deadline was checked above. The insert statement
      // is what decides whether the database clock is still inside the window.
      approvalTime: input.expiresAt,
      bindPreparedExpiry: true,
    });
    if (!recorded.created) return { ok: false, reason: 'replay' };
  } catch (error) {
    if (isPersistenceError(error) && error.code === 'IDEMPOTENCY_KEY_CONFLICT') {
      return { ok: false, reason: 'replay' };
    }
    if (
      isPersistenceError(error) &&
      error.code === 'INVALID_STATE' &&
      error.message.includes('prepared ticket expired')
    ) {
      return { ok: false, reason: 'expired' };
    }
    throw error;
  }
  return { ok: true };
}
