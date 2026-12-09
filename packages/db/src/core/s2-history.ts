import { createHash, randomBytes } from 'node:crypto';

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
  createCoreRequest,
  finishCoreExecution,
  getCoreRequest,
  markCoreRequestStatus,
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
] as const;

export type S2EventKind = (typeof S2_EVENT_KINDS)[number];

export const S2_ACTOR_ROLES = ['authorizer', 'executor', 'gate', 'verifier'] as const;

export type S2ActorRole = (typeof S2_ACTOR_ROLES)[number];

const ROLE_KINDS: Record<S2ActorRole, readonly S2EventKind[]> = {
  authorizer: ['action_prepared', 'approval', 'ticket_issued'],
  executor: ['action_prepared'],
  gate: ['ticket_consumed', 'gate_dispatch'],
  verifier: ['verification', 'security_stop'],
};

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const CONTENT_TYPE =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}$/;
const SIGNATURE = /^[A-Za-z0-9+/=_-]{16,512}$/;
const GENESIS = '0'.repeat(32);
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
  signature?: string | null;
  decision?: string | null;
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
  signature: string | null;
  decision: string | null;
}

export interface S2ChainRow {
  seq: number;
  prevHash: string;
  rowHash: string;
  organizationId: string;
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
  signature: string | null;
  decision: string | null;
}

export type S2VerifyResult =
  { ok: true; issuedDigest: string } | { ok: false; reason: 'unissued-forward' | 'broken-chain' };

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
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

/**
 * Canonical chain material. The SQL trigger joins the same fields with '|' and hashes with md5.
 * NULL is an empty string. The raw nonce is not an input. Action digests stay sha256.
 */
export function s2EventRowHash(row: S2ChainRow): string {
  const material = [
    row.organizationId,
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
    row.decision ?? '',
  ].join('|');
  return createHash('md5').update(material, 'utf8').digest('hex');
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
  const decision = optionalText(input.decision);
  if (decision !== null && !TOKEN.test(decision)) {
    throw persistenceValidation('S2 decision is not a bounded token.');
  }
  if (kind === 'action_prepared' && (!bodySha256 || !cookieSha256 || !contentType || !method)) {
    throw persistenceValidation('S2 prepared action stores digest fields only.');
  }
  if (kind === 'approval' && (!signerKeyId || !signature || decision !== 'approved')) {
    throw persistenceValidation('S2 approval stores a signer key id and a signature.');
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
    signature,
    decision,
  ];
  if (stored.some((field) => field !== null && field.includes(input.nonce))) {
    throw persistenceValidation('S2 history stores hashes, not the raw nonce.');
  }
  if (
    [signerKeyId, signature, decision, contentType].some(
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
    signature,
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
    signature: string | null;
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
    existing.signature === input.signature &&
    existing.decision === input.decision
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

async function alignOperationalState(
  tx: DbTransaction,
  requestId: string,
  executionId: string | null,
  input: NormalizedS2Event,
): Promise<void> {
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

async function insertS2Event(
  db: DbClient,
  input: NormalizedS2Event,
): Promise<{ record: S2ChainRow & { id: string; requestId: string }; created: boolean }> {
  const request = await createCoreRequest(db, {
    organizationId: input.organizationId,
    actorId: S2_ACTOR,
    source: S2_ACTOR,
    derivedDescription: `s2-action ${input.actionId}`,
    workflowId: S2_ACTOR,
    workflowVersion: '1',
    idempotencyKey: input.actionId,
  });

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.organizationId}), hashtext(${input.actionId}))`;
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

    let executionId: string | null = null;
    if (input.kind !== 'action_prepared' && input.kind !== 'approval') {
      const prior = await tx.coreExecution.findFirst({
        where: { organizationId: input.organizationId, requestId: request.record.id },
        orderBy: { startedAt: 'desc' },
      });
      if (prior) {
        executionId = prior.id;
      } else {
        const created = await createCoreExecution(tx, {
          requestId: request.record.id,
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

    const inserted = await tx.coreActionEvent.create({
      data: {
        id: newId(),
        organizationId: input.organizationId,
        requestId: request.record.id,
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
        signature: input.signature,
        decision: input.decision,
      },
    });
    const stored = await tx.coreActionEvent.findFirst({ where: { id: inserted.id } });
    if (!stored) {
      throw persistenceValidation('S2 action event was not readable after insert.');
    }
    await alignOperationalState(tx, request.record.id, executionId ?? stored.executionId, input);
    return { record: stored, created: true };
  });
}

/** Append one S2 history event. The same action, nonce, and kind returns the existing row. */
export async function recordS2Event(db: DbClient, input: RecordS2EventInput) {
  const normalized = normalize(input);
  try {
    return await insertS2Event(db, normalized);
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    return insertS2Event(db, normalized);
  }
}

/** Insert the one consumption row. A second call does not add a row. */
export async function consumeS2Ticket(
  db: DbClient,
  input: Omit<RecordS2EventInput, 'kind' | 'actorRole' | 'decision'> & { decision?: string | null },
) {
  const result = await recordS2Event(db, {
    ...input,
    kind: 'ticket_consumed',
    actorRole: 'gate',
    decision: input.decision ?? 'consumed',
  });
  return {
    outcome: result.created ? ('consumed' as const) : ('already_consumed' as const),
    record: result.record,
  };
}

export async function listS2ActionHistory(db: DbClient, organizationId: string, actionId: string) {
  return db.coreActionEvent.findMany({
    where: { organizationId, actionId },
    orderBy: { seq: 'asc' },
  });
}

/**
 * Compare a gate forward to the digest on the authorizer's ticket_issued row.
 * An executor action_prepared row is not an issued record.
 */
export async function verifyS2Forward(
  db: DbClient,
  input: { organizationId: string; actionId: string; forwardDigest: string },
): Promise<S2VerifyResult> {
  if (!HEX64.test(input.forwardDigest)) {
    return { ok: false, reason: 'unissued-forward' };
  }
  const rows = await listS2ActionHistory(db, input.organizationId, input.actionId);
  if (!s2ChainIntact(rows)) return { ok: false, reason: 'broken-chain' };
  const issued = rows.filter(
    (row) => row.kind === 'ticket_issued' && row.actorRole === 'authorizer',
  );
  const match = issued.find((row) => row.digest === input.forwardDigest);
  if (!match?.digest) return { ok: false, reason: 'unissued-forward' };
  return { ok: true, issuedDigest: match.digest };
}
