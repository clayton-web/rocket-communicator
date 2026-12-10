import { createHash, createPublicKey, randomBytes } from 'node:crypto';

import {
  ACTION_TTL_MS,
  APPROVAL_NONCE_PATTERN,
  isActionId,
  isLowS,
  isP256PublicKey,
  parseApprovalPayload,
  verifyApproval,
} from '@aicaa/s2-action/owner';

import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';
import {
  idempotencyKeyConflict,
  invalidState,
  persistenceValidation,
} from '../errors/persistence-errors.js';
import { Prisma } from '../generated/client/index.js';
import {
  canTransitionCoreStatus,
  createCoreAuditEvent,
  createCoreExecution,
  finishCoreExecution,
  getCoreRequest,
  markCoreRequestStatus,
  type CoreDb,
  type CoreStatus,
} from './core-repository.js';

export const S2_EVENT_KINDS = [
  'action_prepared',
  'approval',
  'ticket_issued',
  'ticket_consumed',
  'gate_dispatch',
  'verification',
  'security_stop',
  'consequential_outcome',
] as const;

export type S2EventKind = (typeof S2_EVENT_KINDS)[number];

export const S2_ACTOR_ROLES = ['authorizer', 'executor', 'gate', 'verifier'] as const;

export type S2ActorRole = (typeof S2_ACTOR_ROLES)[number];

const ROLE_KINDS: Record<S2ActorRole, readonly S2EventKind[]> = {
  authorizer: ['action_prepared', 'approval', 'ticket_issued'],
  executor: ['action_prepared', 'consequential_outcome'],
  gate: ['ticket_consumed', 'gate_dispatch'],
  verifier: ['verification', 'security_stop', 'consequential_outcome'],
};

const GATE_EVIDENCE_KINDS = ['ticket_issued', 'ticket_consumed', 'gate_dispatch'] as const;

export const CONSEQUENTIAL_OUTCOMES = [
  'dispatched',
  'completed_verified',
  'outcome_uncertain',
] as const;

export type ConsequentialOutcome = (typeof CONSEQUENTIAL_OUTCOMES)[number];

const OUTCOME_DECISIONS = [...CONSEQUENTIAL_OUTCOMES, 'released'] as const;

export function consequentialTransition(from: string | null, to: string): boolean {
  if (to === 'released') return from === null;
  if (from === null) return (CONSEQUENTIAL_OUTCOMES as readonly string[]).includes(to);
  if (from === 'dispatched') return to === 'completed_verified' || to === 'outcome_uncertain';
  if (from === 'outcome_uncertain') return to === 'completed_verified';
  return false;
}

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const CONTENT_TYPE =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}$/;
const SIGNATURE = /^[A-Za-z0-9+/=_-]{16,512}$/;
const GENESIS = '0'.repeat(64);
const SPKI = /^[A-Za-z0-9+/]{16,508}={0,2}$/;
const S2_ACTOR = 's2-action';

const DIGEST_REQUIRED = new Set<S2EventKind>([
  'action_prepared',
  'approval',
  'ticket_issued',
  'ticket_consumed',
  'gate_dispatch',
]);

export interface RecordS2EventInput {
  organizationId: string;
  actionId: string;
  nonce: string;
  kind: S2EventKind;
  actorRole: S2ActorRole;
  digest?: string | null;
  bodySha256?: string | null;
  cookieSha256?: string | null;
  contentType?: string | null;
  method?: string | null;
  signerKeyId?: string | null;
  signerSpki?: string | null;
  /** Enrolled owner SPKI. An approval is accepted only for this key. */
  enrolledSignerSpki?: string | null;
  signature?: string | null;
  approvalPayload?: string | null;
  decision?: string | null;
  /**
   * Clock for expiry and the TTL cap. The importer passes the issued file mtime.
   * A direct record uses the time of the call. This is not the prepared row's recorded_at.
   */
  approvalTime?: number | null;
  /**
   * Event time. Ignored unless allowTestClock is set, and rejected in production.
   * The prepared row's recorded_at otherwise comes from the database clock.
   * rocket_runner inserts ignore a client timestamp even then.
   */
  recordedAt?: Date | null;
  /** Test-only permission to store recordedAt. Production throws if recordedAt is set. */
  allowTestClock?: boolean;
  /**
   * Insert an approval only when the prepared row is still inside the 120s window
   * at the insert statement itself. The predicate and the insert are one statement.
   */
  bindPreparedExpiry?: boolean;
}

interface NormalizedS2Event {
  organizationId: string;
  actionId: string;
  nonceSha256: string;
  kind: S2EventKind;
  actorRole: S2ActorRole;
  digest: string | null;
  bodySha256: string | null;
  cookieSha256: string | null;
  contentType: string | null;
  method: string | null;
  signerKeyId: string | null;
  signerSpki: string | null;
  signature: string | null;
  approvalPayload: string | null;
  decision: string | null;
}

export interface S2ChainRow {
  seq: number;
  prevHash: string;
  rowHash: string;
  organizationId: string;
  requestId: string;
  executionId: string | null;
  actionId: string;
  nonceSha256: string;
  kind: string;
  actorRole: string;
  digest: string | null;
  bodySha256: string | null;
  cookieSha256: string | null;
  contentType: string | null;
  method: string | null;
  signerKeyId: string | null;
  signerSpki: string | null;
  signature: string | null;
  approvalPayload: string | null;
  decision: string | null;
}

export type S2VerifyFailure =
  | 'unissued-forward'
  | 'unmatched-effect'
  | 'unmatched-forward'
  | 'unapproved-issue'
  | 'broken-chain'
  | 'refused'
  | 'failed';

export type S2VerifyResult =
  { ok: true; issuedDigest: string } | { ok: false; reason: S2VerifyFailure };

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** The signed S2 owner message. Returns null when the text is not that message. */
export function parseS2ApprovalPayload(payload: string): {
  id: string;
  digest: string;
  nonce: string;
  expiresAt: number;
} | null {
  const claims = parseApprovalPayload(payload);
  if (!claims || !isActionId(claims.id) || !HEX64.test(claims.digest)) return null;
  if (!APPROVAL_NONCE_PATTERN.test(claims.approvalNonce)) return null;
  return {
    id: claims.id,
    digest: claims.digest,
    nonce: claims.approvalNonce,
    expiresAt: claims.expiresAt,
  };
}

function newId(): string {
  return `s2e_${randomBytes(16).toString('hex')}`;
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function requiredToken(value: string, label: string): string {
  if (!TOKEN.test(value)) {
    throw persistenceValidation(`S2 ${label} is not a bounded token.`);
  }
  return value;
}

function optionalHex(value: string | null | undefined, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (!HEX64.test(value)) {
    throw persistenceValidation(`S2 ${label} must be a sha256 hex digest.`);
  }
  return value;
}

function optionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  return value;
}

function prefixed(value: string): string {
  return `${Buffer.byteLength(value, 'utf8')}:${value}`;
}

/**
 * Canonical chain material. Each field is its UTF-8 byte length, a colon, then the bytes.
 * NULL is an empty string. Order matches the SQL trigger, including request and execution ids.
 */
export function s2EventRowHash(row: S2ChainRow): string {
  const material = [
    row.organizationId,
    row.requestId,
    row.executionId ?? '',
    row.actionId,
    row.nonceSha256,
    row.kind,
    row.actorRole,
    String(row.seq),
    row.prevHash,
    row.digest ?? '',
    row.bodySha256 ?? '',
    row.cookieSha256 ?? '',
    row.contentType ?? '',
    row.method ?? '',
    row.signerKeyId ?? '',
    row.signature ?? '',
    row.approvalPayload ?? '',
    row.signerSpki ?? '',
    row.decision ?? '',
  ]
    .map(prefixed)
    .join('');
  return sha256(material);
}

/**
 * P-256 ECDSA with SHA-256 over a strict low-S DER signature.
 * The public key must be the enrolled owner SPKI. High-S and every other algorithm are rejected.
 * Replacing this function and `spkiFromPem` is the algorithm swap. There is no second algorithm.
 */
export function s2ApprovalSignatureOk(input: {
  payload: string;
  signature: string;
  signerSpki: string;
  signerKeyId: string;
  enrolledSignerSpki: string;
}): boolean {
  if (input.signerSpki !== input.enrolledSignerSpki) return false;
  let spki: Buffer;
  try {
    spki = Buffer.from(input.enrolledSignerSpki, 'base64');
  } catch {
    return false;
  }
  const keyId = createHash('sha256').update(spki).digest('hex');
  if (spki.length < 16 || keyId !== input.signerKeyId) return false;
  let pem: string;
  try {
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    const exported = key.export({ type: 'spki', format: 'pem' });
    pem = typeof exported === 'string' ? exported : exported.toString();
  } catch {
    return false;
  }
  if (!isP256PublicKey(pem)) return false;
  const signature = Buffer.from(input.signature, 'base64');
  if (!isLowS(signature)) return false;
  try {
    return verifyApproval(pem, input.payload, signature);
  } catch {
    return false;
  }
}

export function s2ChainIntact(rows: readonly S2ChainRow[]): boolean {
  let previous = GENESIS;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row || row.seq !== index || row.prevHash !== previous) return false;
    if (row.rowHash !== s2EventRowHash(row)) return false;
    previous = row.rowHash;
  }
  return true;
}

function normalize(input: RecordS2EventInput): NormalizedS2Event {
  const actorRole = input.actorRole;
  const kind = input.kind;
  if (!S2_ACTOR_ROLES.includes(actorRole) || !S2_EVENT_KINDS.includes(kind)) {
    throw persistenceValidation('S2 event kind or role is not recognized.');
  }
  if (!ROLE_KINDS[actorRole].includes(kind)) {
    throw invalidState(`S2 role ${actorRole} cannot record ${kind}.`);
  }
  if (input.nonce.length < 8 || input.nonce.length > 512 || input.nonce.includes('\0')) {
    throw persistenceValidation('S2 nonce is not usable as an idempotency key.');
  }
  if (input.nonce.includes('PRIVATE KEY')) {
    throw persistenceValidation('S2 history must not store key material.');
  }
  const digest = optionalHex(input.digest, 'digest');
  const bodySha256 = optionalHex(input.bodySha256, 'body hash');
  const cookieSha256 = optionalHex(input.cookieSha256, 'cookie hash');
  if (DIGEST_REQUIRED.has(kind) && !digest) {
    throw persistenceValidation('S2 action history requires a digest.');
  }
  const contentType = optionalText(input.contentType);
  if (contentType !== null && !CONTENT_TYPE.test(contentType)) {
    throw persistenceValidation('S2 content type is not a media type.');
  }
  const method = optionalText(input.method);
  if (method !== null && !METHODS.has(method)) {
    throw persistenceValidation('S2 method is not an HTTP method.');
  }
  const signerKeyId = optionalText(input.signerKeyId);
  if (signerKeyId !== null && !HEX64.test(signerKeyId)) {
    throw persistenceValidation('S2 signer key id must be a sha256 hex digest.');
  }
  const signature = optionalText(input.signature);
  if (signature !== null && !SIGNATURE.test(signature)) {
    throw persistenceValidation('S2 signature is not a bounded signature encoding.');
  }
  const signerSpki = optionalText(input.signerSpki);
  if (signerSpki !== null && !SPKI.test(signerSpki)) {
    throw persistenceValidation('S2 signer SPKI is not a bounded public key.');
  }
  const approvalPayload = optionalText(input.approvalPayload);
  if (approvalPayload !== null && approvalPayload.length > 2000) {
    throw persistenceValidation('S2 approval payload is too long.');
  }
  const decision = optionalText(input.decision);
  if (decision !== null && !TOKEN.test(decision)) {
    throw persistenceValidation('S2 decision is not a bounded token.');
  }
  if (kind === 'action_prepared' && (!bodySha256 || !cookieSha256 || !contentType || !method)) {
    throw persistenceValidation('S2 prepared action stores digest fields only.');
  }
  if (kind === 'approval') {
    const claims = approvalPayload ? parseS2ApprovalPayload(approvalPayload) : null;
    const enrolledSignerSpki = optionalText(input.enrolledSignerSpki);
    const approvalTime =
      typeof input.approvalTime === 'number' && Number.isFinite(input.approvalTime)
        ? input.approvalTime
        : Date.now();
    if (claims && claims.expiresAt > approvalTime + ACTION_TTL_MS) {
      throw persistenceValidation('S2 approval expiry exceeds the action TTL.');
    }
    // The insert statement checks the database clock. A check here would accept
    // a ticket that expires before that insert runs.
    if (claims && !input.bindPreparedExpiry && approvalTime > claims.expiresAt) {
      throw persistenceValidation('S2 approval has expired.');
    }
    if (
      !signerKeyId ||
      !signature ||
      !signerSpki ||
      !enrolledSignerSpki ||
      !approvalPayload ||
      !digest ||
      decision !== 'approved' ||
      !claims ||
      claims.id !== input.actionId ||
      claims.digest !== digest ||
      sha256(claims.nonce) !== sha256(input.nonce) ||
      !s2ApprovalSignatureOk({
        payload: approvalPayload,
        signature,
        signerSpki,
        signerKeyId,
        enrolledSignerSpki,
      })
    ) {
      throw persistenceValidation('S2 approval is not bound to this action.');
    }
  }
  if (kind === 'consequential_outcome') {
    if (!decision || !(OUTCOME_DECISIONS as readonly string[]).includes(decision)) {
      throw persistenceValidation('S2 consequential outcome is not a known state.');
    }
    if (decision === 'completed_verified' && actorRole !== 'verifier') {
      throw invalidState('S2 completed_verified requires the verifier role.');
    }
    if (decision !== 'completed_verified' && actorRole !== 'executor') {
      throw invalidState('S2 role cannot record that consequential outcome.');
    }
  }
  if (
    (kind === 'verification' || kind === 'security_stop' || kind === 'ticket_issued') &&
    !decision
  ) {
    throw persistenceValidation('S2 history requires a decision token.');
  }
  const stored = [
    digest,
    bodySha256,
    cookieSha256,
    contentType,
    method,
    signerKeyId,
    signerSpki,
    signature,
    decision,
  ];
  if (stored.some((field) => field !== null && field.includes(input.nonce))) {
    throw persistenceValidation('S2 history stores hashes, not the raw nonce.');
  }
  if (
    [signerKeyId, signerSpki, signature, decision, contentType].some(
      (field) => field !== null && (field.includes('PRIVATE KEY') || field.includes('BEGIN ')),
    )
  ) {
    throw persistenceValidation('S2 history must not store key material.');
  }
  return {
    organizationId: requiredToken(input.organizationId, 'organization id'),
    actionId: requiredToken(input.actionId, 'action id'),
    nonceSha256: sha256(input.nonce),
    kind,
    actorRole,
    digest,
    bodySha256,
    cookieSha256,
    contentType,
    method,
    signerKeyId,
    signerSpki,
    signature,
    approvalPayload,
    decision,
  };
}

function sameMaterial(
  existing: {
    digest: string | null;
    bodySha256: string | null;
    cookieSha256: string | null;
    contentType: string | null;
    method: string | null;
    signerKeyId: string | null;
    signerSpki: string | null;
    signature: string | null;
    approvalPayload: string | null;
    decision: string | null;
    actorRole: string;
  },
  input: NormalizedS2Event,
): boolean {
  return (
    existing.actorRole === input.actorRole &&
    existing.digest === input.digest &&
    existing.bodySha256 === input.bodySha256 &&
    existing.cookieSha256 === input.cookieSha256 &&
    existing.contentType === input.contentType &&
    existing.method === input.method &&
    existing.signerKeyId === input.signerKeyId &&
    existing.signerSpki === input.signerSpki &&
    existing.signature === input.signature &&
    existing.approvalPayload === input.approvalPayload &&
    existing.decision === input.decision
  );
}

function isS2Request(
  row: { workflowId: string; source: string; derivedDescription: string },
  actionId: string,
): boolean {
  return (
    row.workflowId === S2_ACTOR &&
    row.source === S2_ACTOR &&
    row.derivedDescription === `s2-action ${actionId}`
  );
}

async function moveRequest(
  tx: DbTransaction,
  organizationId: string,
  requestId: string,
  to: CoreStatus,
): Promise<void> {
  const current = await getCoreRequest(tx, organizationId, requestId);
  const from = current.status as CoreStatus;
  if (from === to || !canTransitionCoreStatus(from, to)) return;
  await markCoreRequestStatus(tx, organizationId, requestId, to);
}

export async function alignOperationalState(
  tx: DbTransaction,
  requestId: string,
  executionId: string | null,
  input: NormalizedS2Event,
): Promise<void> {
  const tagged = await getCoreRequest(tx, input.organizationId, requestId);
  if (!isS2Request(tagged, input.actionId)) {
    throw idempotencyKeyConflict('S2 history cannot change a request that is not an S2 action.');
  }
  if (input.kind === 'approval') {
    await moveRequest(tx, input.organizationId, requestId, 'running');
    await moveRequest(tx, input.organizationId, requestId, 'awaiting_approval');
  } else if (
    input.kind === 'ticket_issued' ||
    input.kind === 'ticket_consumed' ||
    input.kind === 'gate_dispatch'
  ) {
    await moveRequest(tx, input.organizationId, requestId, 'running');
  } else if (input.kind === 'verification') {
    const matched = input.decision === 'matched';
    await moveRequest(tx, input.organizationId, requestId, matched ? 'completed' : 'failed');
    if (executionId) {
      await finishCoreExecution(tx, {
        organizationId: input.organizationId,
        executionId,
        status: matched ? 'completed' : 'failed',
        completedAt: new Date(),
        durationMs: 0,
        outcomeKind: input.decision,
        verificationReference: input.digest ?? input.decision,
        errorClass: matched ? null : input.decision,
        stepCount: 1,
        attempt: 1,
        isRetry: false,
      });
    }
  } else if (input.kind === 'security_stop') {
    await moveRequest(tx, input.organizationId, requestId, 'failed');
    if (executionId) {
      await finishCoreExecution(tx, {
        organizationId: input.organizationId,
        executionId,
        status: 'failed',
        completedAt: new Date(),
        durationMs: 0,
        outcomeKind: 'refused',
        verificationReference: null,
        errorClass: input.decision,
        stepCount: 1,
        attempt: 1,
        isRetry: false,
      });
    }
    await createCoreAuditEvent(tx, {
      organizationId: input.organizationId,
      actorKind: 'system',
      ownerId: null,
      action: 'security_stop',
      outcome: input.decision ?? 'stopped',
      requestId,
      executionId,
      correlationId: input.actionId,
      note: `s2 security stop ${input.decision ?? 'stopped'}`,
    });
  }
}

async function ensureS2Request(db: CoreDb, input: NormalizedS2Event) {
  const existing = await db.coreRequest.findFirst({
    where: { organizationId: input.organizationId, idempotencyKey: input.actionId },
  });
  if (existing) {
    if (!isS2Request(existing, input.actionId)) {
      throw idempotencyKeyConflict('S2 action id collides with a request that is not S2.');
    }
    return existing;
  }
  const created = await db.coreRequest.create({
    data: {
      id: `cr_${randomBytes(16).toString('hex')}`,
      organizationId: input.organizationId,
      actorId: S2_ACTOR,
      source: S2_ACTOR,
      derivedDescription: `s2-action ${input.actionId}`,
      workflowId: S2_ACTOR,
      workflowVersion: '1',
      status: 'pending',
      idempotencyKey: input.actionId,
    },
  });
  await createCoreAuditEvent(db, {
    organizationId: input.organizationId,
    actorKind: 'owner',
    ownerId: S2_ACTOR,
    action: 'turn_accepted',
    outcome: 'recorded',
    requestId: created.id,
    executionId: null,
    correlationId: input.actionId,
    note: `s2-action ${input.actionId}`,
  });
  return created;
}

interface WriteOptions {
  recordedAt?: Date | null;
  bindPreparedExpiry?: boolean;
}

function writeOptions(input: RecordS2EventInput): WriteOptions {
  const asksForClock = input.recordedAt != null || input.allowTestClock === true;
  if (asksForClock && process.env.NODE_ENV === 'production') {
    throw persistenceValidation('S2 recorded_at is the database clock.');
  }
  if (input.recordedAt && input.allowTestClock !== true) {
    throw persistenceValidation('S2 recorded_at is the database clock.');
  }
  if (input.allowTestClock === true && process.env.S2_TEST_CLOCK !== '1') {
    throw persistenceValidation('S2 test clock is not enabled.');
  }
  const clockAllowed =
    input.allowTestClock === true &&
    process.env.S2_TEST_CLOCK === '1' &&
    process.env.NODE_ENV !== 'production';
  return {
    recordedAt: clockAllowed ? (input.recordedAt ?? null) : null,
    bindPreparedExpiry: input.bindPreparedExpiry === true,
  };
}

async function insertApprovalWhileCurrent(
  tx: CoreDb,
  requestId: string,
  input: NormalizedS2Event,
): Promise<{ id: string } | 'expired' | 'replay'> {
  const id = newId();
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO core_action_event (
      id, organization_id, request_id, execution_id, action_id, nonce_sha256,
      kind, actor_role, seq, prev_hash, row_hash, digest,
      body_sha256, cookie_sha256, content_type, method,
      signer_key_id, signer_spki, signature, approval_payload, decision
    )
    SELECT
      ${id}, ${input.organizationId}, ${requestId}, NULL, ${input.actionId}, ${input.nonceSha256},
      ${input.kind}, ${input.actorRole}, 0, ${GENESIS}, ${GENESIS}, ${input.digest},
      ${input.bodySha256}, ${input.cookieSha256}, ${input.contentType}, ${input.method},
      ${input.signerKeyId}, ${input.signerSpki}, ${input.signature}, ${input.approvalPayload},
      ${input.decision}
    FROM core_action_event AS prepared
    WHERE prepared.organization_id = ${input.organizationId}
      AND prepared.action_id = ${input.actionId}
      AND prepared.nonce_sha256 = ${input.nonceSha256}
      AND prepared.kind = 'action_prepared'
      AND statement_timestamp() <= prepared.recorded_at + interval '120 seconds'
      AND NOT EXISTS (
        SELECT 1 FROM core_action_event AS existing
        WHERE existing.organization_id = ${input.organizationId}
          AND existing.action_id = ${input.actionId}
          AND existing.nonce_sha256 = ${input.nonceSha256}
          AND existing.kind = 'approval'
      )
    RETURNING id
  `;
  const inserted = rows[0];
  if (inserted) return { id: inserted.id };
  const existing = await tx.coreActionEvent.findFirst({
    where: {
      organizationId: input.organizationId,
      actionId: input.actionId,
      nonceSha256: input.nonceSha256,
      kind: 'approval',
    },
  });
  if (existing) return 'replay';
  return 'expired';
}

async function writeS2Event(
  db: CoreDb,
  input: NormalizedS2Event,
  options?: WriteOptions,
): Promise<{ record: S2ChainRow & { id: string; requestId: string }; created: boolean }> {
  const request = await ensureS2Request(db, input);
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.organizationId}), hashtext(${input.actionId}))`;
  const tx = db;
  if (input.kind === 'ticket_consumed') {
    const consumed = await tx.coreActionEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        actionId: input.actionId,
        kind: 'ticket_consumed',
      },
    });
    if (consumed) return { record: consumed, created: false };
  }
  const existing = await tx.coreActionEvent.findFirst({
    where: {
      organizationId: input.organizationId,
      actionId: input.actionId,
      nonceSha256: input.nonceSha256,
      kind: input.kind,
    },
  });
  if (existing) {
    if (!sameMaterial(existing, input)) {
      throw idempotencyKeyConflict('S2 action event was reused with different material.');
    }
    return { record: existing, created: false };
  }

  if (input.kind === 'consequential_outcome') {
    const prior = await tx.coreActionEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        actionId: input.actionId,
        kind: 'consequential_outcome',
      },
      orderBy: { seq: 'desc' },
    });
    if (!consequentialTransition(prior?.decision ?? null, input.decision ?? '')) {
      throw invalidState('S2 consequential outcome cannot change.');
    }
  }

  let executionId: string | null = null;
  if (
    input.kind !== 'action_prepared' &&
    input.kind !== 'approval' &&
    input.kind !== 'consequential_outcome'
  ) {
    const prior = await tx.coreExecution.findFirst({
      where: { organizationId: input.organizationId, requestId: request.id },
      orderBy: { startedAt: 'desc' },
    });
    if (prior) {
      executionId = prior.id;
    } else {
      const created = await createCoreExecution(tx, {
        requestId: request.id,
        organizationId: input.organizationId,
        method: 'browser-deterministic',
        engine: 's2-gate',
        status: 'running',
        attempt: 1,
        isRetry: false,
        startedAt: new Date(),
        contextDigest: input.digest,
      });
      executionId = created.id;
    }
  }

  const recordedAt = options?.recordedAt;
  if (options?.bindPreparedExpiry && input.kind === 'approval') {
    const outcome = await insertApprovalWhileCurrent(tx, request.id, input);
    if (outcome === 'expired') {
      throw invalidState('S2 prepared ticket expired.');
    }
    if (outcome === 'replay') {
      const replay = await tx.coreActionEvent.findFirst({
        where: {
          organizationId: input.organizationId,
          actionId: input.actionId,
          nonceSha256: input.nonceSha256,
          kind: 'approval',
        },
      });
      if (!replay) {
        throw persistenceValidation('S2 approval was not readable after insert.');
      }
      return { record: replay, created: false };
    }
    const storedApproval = await tx.coreActionEvent.findFirst({ where: { id: outcome.id } });
    if (!storedApproval) {
      throw persistenceValidation('S2 approval was not readable after insert.');
    }
    await alignOperationalState(tx, request.id, storedApproval.executionId, input);
    return { record: storedApproval, created: true };
  }

  const inserted = await tx.coreActionEvent.create({
    data: {
      id: newId(),
      organizationId: input.organizationId,
      requestId: request.id,
      executionId,
      actionId: input.actionId,
      nonceSha256: input.nonceSha256,
      kind: input.kind,
      actorRole: input.actorRole,
      seq: 0,
      prevHash: GENESIS,
      rowHash: GENESIS,
      digest: input.digest,
      bodySha256: input.bodySha256,
      cookieSha256: input.cookieSha256,
      contentType: input.contentType,
      method: input.method,
      signerKeyId: input.signerKeyId,
      signerSpki: input.signerSpki,
      signature: input.signature,
      approvalPayload: input.approvalPayload,
      decision: input.decision,
      ...(recordedAt ? { recordedAt } : {}),
    },
  });
  const stored = await tx.coreActionEvent.findFirst({ where: { id: inserted.id } });
  if (!stored) {
    throw persistenceValidation('S2 action event was not readable after insert.');
  }
  await alignOperationalState(tx, request.id, executionId ?? stored.executionId, input);
  return { record: stored, created: true };
}

/** Append one S2 history event. The same action, nonce, and kind returns the existing row. */
export async function recordS2Event(db: DbClient, input: RecordS2EventInput) {
  const normalized = normalize(input);
  const options = writeOptions(input);
  const write = () => db.$transaction((tx) => writeS2Event(tx, normalized, options));
  try {
    return await write();
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    return write();
  }
}

/** Append one event on a transaction the caller already opened. */
export async function recordS2EventInTransaction(tx: DbTransaction, input: RecordS2EventInput) {
  return writeS2Event(tx, normalize(input), writeOptions(input));
}

/** Write several events for one import. One transaction, so a failure keeps none of them. */
export async function recordS2Events(db: DbClient, events: readonly RecordS2EventInput[]) {
  const normalized = events.map(normalize);
  const write = () =>
    db.$transaction(async (tx) => {
      const written = [];
      for (const event of normalized) {
        written.push(await writeS2Event(tx, event));
      }
      return written;
    });
  try {
    return await write();
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    return write();
  }
}

async function findConsumption(db: DbClient, organizationId: string, actionId: string) {
  return db.coreActionEvent.findFirst({
    where: { organizationId, actionId, kind: 'ticket_consumed' },
    orderBy: { seq: 'asc' },
  });
}

/** Insert the one consumption row for an action. A different nonce does not add a second row. */
export async function consumeS2Ticket(
  db: DbClient,
  input: Omit<RecordS2EventInput, 'kind' | 'actorRole' | 'decision'> & { decision?: string | null },
) {
  const released = await db.coreActionEvent.findFirst({
    where: {
      organizationId: input.organizationId,
      actionId: input.actionId,
      kind: 'consequential_outcome',
      decision: 'released',
    },
  });
  if (released) {
    throw invalidState('S2 ticket consumption refuses a released action.');
  }
  const prior = await findConsumption(db, input.organizationId, input.actionId);
  if (prior) return { outcome: 'already_consumed' as const, record: prior };
  try {
    const result = await recordS2Event(db, {
      ...input,
      kind: 'ticket_consumed',
      actorRole: 'gate',
      decision: input.decision ?? 'consumed',
    });
    if (result.created) return { outcome: 'consumed' as const, record: result.record };
    const row = (await findConsumption(db, input.organizationId, input.actionId)) ?? result.record;
    return { outcome: 'already_consumed' as const, record: row };
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const row = await findConsumption(db, input.organizationId, input.actionId);
    if (!row) throw error;
    return { outcome: 'already_consumed' as const, record: row };
  }
}

export async function listS2ActionHistory(db: CoreDb, organizationId: string, actionId: string) {
  return db.coreActionEvent.findMany({
    where: { organizationId, actionId },
    orderBy: { seq: 'asc' },
  });
}

/**
 * Compare a gate forward to the authorizer's issued digest and to the signed approval.
 * A security stop on the action makes the comparison fail.
 */
export async function verifyS2Forward(
  db: CoreDb,
  input: { organizationId: string; actionId: string; forwardDigest: string },
): Promise<S2VerifyResult> {
  if (!HEX64.test(input.forwardDigest)) {
    return { ok: false, reason: 'unissued-forward' };
  }
  const rows = await listS2ActionHistory(db, input.organizationId, input.actionId);
  if (!s2ChainIntact(rows)) return { ok: false, reason: 'broken-chain' };
  if (rows.some((row) => row.kind === 'security_stop')) return { ok: false, reason: 'failed' };
  const issued = new Set(
    rows
      .filter((row) => row.kind === 'ticket_issued' && row.actorRole === 'authorizer')
      .map((row) => row.digest)
      .filter((digest): digest is string => digest !== null),
  );
  const approved = new Set(
    rows
      .filter(
        (row) =>
          row.kind === 'approval' && row.actorRole === 'authorizer' && row.decision === 'approved',
      )
      .map((row) => row.digest)
      .filter((digest): digest is string => digest !== null),
  );
  if ([...issued].some((digest) => !approved.has(digest))) {
    return { ok: false, reason: 'unapproved-issue' };
  }
  const forwards = rows.filter((row) => row.kind === 'gate_dispatch' && row.decision === 'forward');
  if (forwards.some((row) => !row.digest || !issued.has(row.digest))) {
    return { ok: false, reason: 'unissued-forward' };
  }
  if (!issued.has(input.forwardDigest)) return { ok: false, reason: 'unissued-forward' };
  if (!approved.has(input.forwardDigest)) return { ok: false, reason: 'unapproved-issue' };
  const verification = [...rows].reverse().find((row) => row.kind === 'verification');
  if (verification && verification.decision !== 'matched') {
    const reason = verification.decision;
    if (
      reason === 'unissued-forward' ||
      reason === 'unmatched-effect' ||
      reason === 'unmatched-forward' ||
      reason === 'unapproved-issue' ||
      reason === 'refused' ||
      reason === 'failed'
    ) {
      return { ok: false, reason };
    }
    return { ok: false, reason: 'failed' };
  }
  return { ok: true, issuedDigest: input.forwardDigest };
}

export type ConsequentialControl = 'cancel' | 'emergency_stop' | 'revocation';

function isPreservedOutcome(decision: string | null | undefined): decision is ConsequentialOutcome {
  return (
    decision === 'dispatched' ||
    decision === 'completed_verified' ||
    decision === 'outcome_uncertain'
  );
}

/** Latest preserved outcome. A pre-dispatch release is not an outcome. */
export async function readConsequentialOutcome(
  db: CoreDb,
  organizationId: string,
  actionId: string,
): Promise<ConsequentialOutcome | null> {
  const row = await db.coreActionEvent.findFirst({
    where: { organizationId, actionId, kind: 'consequential_outcome' },
    orderBy: { seq: 'desc' },
  });
  return isPreservedOutcome(row?.decision) ? row.decision : null;
}

async function preserveConsequentialOutcomeOn(
  tx: CoreDb,
  input: { organizationId: string; actionId: string; control: ConsequentialControl },
): Promise<{ outcome: ConsequentialOutcome | null }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.organizationId}), hashtext(${input.actionId}))`;
  const prepared = await tx.coreActionEvent.findFirst({
    where: {
      organizationId: input.organizationId,
      actionId: input.actionId,
      kind: 'action_prepared',
    },
  });
  if (!prepared) return { outcome: null };
  let outcome = await readConsequentialOutcome(tx, input.organizationId, input.actionId);
  if (!outcome) {
    const evidence = await tx.coreActionEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        actionId: input.actionId,
        kind: { in: [...GATE_EVIDENCE_KINDS] },
      },
    });
    if (evidence) {
      await recordS2EventInTransaction(tx, {
        organizationId: input.organizationId,
        actionId: input.actionId,
        nonce: `uncertain:${input.actionId}`,
        kind: 'consequential_outcome',
        actorRole: 'executor',
        decision: 'outcome_uncertain',
        digest: prepared.digest,
      });
      outcome = 'outcome_uncertain';
    } else {
      const released = await tx.coreActionEvent.findFirst({
        where: {
          organizationId: input.organizationId,
          actionId: input.actionId,
          kind: 'consequential_outcome',
          decision: 'released',
        },
      });
      if (!released) {
        await recordS2EventInTransaction(tx, {
          organizationId: input.organizationId,
          actionId: input.actionId,
          nonce: `released:${input.actionId}`,
          kind: 'consequential_outcome',
          actorRole: 'executor',
          decision: 'released',
          digest: prepared.digest,
        });
      }
    }
  }
  if (outcome && prepared.decision) {
    await tx.coreExecution.updateMany({
      where: {
        organizationId: input.organizationId,
        requestId: prepared.decision,
        status: { in: ['pending', 'running', 'awaiting_approval'] },
      },
      data: { outcomeKind: outcome, errorClass: null },
    });
  }
  await createCoreAuditEvent(tx, {
    organizationId: input.organizationId,
    actorKind: 'system',
    ownerId: null,
    action: `consequential_${input.control}`,
    outcome: outcome ?? 'not_dispatched',
    requestId: prepared.requestId,
    executionId: null,
    correlationId: input.actionId,
    note: `Consequential outcome preserved through ${input.control}.`,
  });
  return { outcome };
}

/**
 * Cancel, emergency stop, and revocation leave a dispatched, verified, or
 * uncertain consequential outcome where it is. They do not dispatch it again.
 * A prepared action the gate has not touched is released so a later attempt
 * can be prepared. Gate evidence is recorded as outcome_uncertain instead,
 * and that action is not repeated.
 */
export async function preserveConsequentialOutcome(
  db: DbClient,
  input: { organizationId: string; actionId: string; control: ConsequentialControl },
): Promise<{ outcome: ConsequentialOutcome | null }> {
  return db.$transaction((tx) => preserveConsequentialOutcomeOn(tx, input));
}

export async function preserveConsequentialOutcomeInTransaction(
  tx: DbTransaction,
  input: { organizationId: string; actionId: string; control: ConsequentialControl },
): Promise<{ outcome: ConsequentialOutcome | null }> {
  return preserveConsequentialOutcomeOn(tx, input);
}

/** Record a consequential outcome. An illegal transition is refused, including a repeat of an uncertain action. */
export async function recordConsequentialOutcome(
  db: DbClient,
  input: {
    organizationId: string;
    actionId: string;
    outcome: ConsequentialOutcome;
    digest?: string | null;
  },
): Promise<void> {
  if (input.outcome === 'completed_verified') {
    const matched = await db.coreActionEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        actionId: input.actionId,
        kind: 'verification',
        decision: 'matched',
      },
    });
    if (!matched) {
      throw invalidState('S2 completed_verified requires a matched verification.');
    }
  }
  await recordS2Event(db, {
    organizationId: input.organizationId,
    actionId: input.actionId,
    nonce: `outcome:${input.outcome}:${input.actionId}`,
    kind: 'consequential_outcome',
    actorRole: input.outcome === 'completed_verified' ? 'verifier' : 'executor',
    decision: input.outcome,
    digest: input.digest ?? null,
  });
}
