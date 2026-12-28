import {
  isEmailIntelligenceSendKind,
  isEmailIntelligenceSendStatus,
  type EmailIntelligenceSendKind,
  type EmailIntelligenceSendStatus,
} from '../../../domain/dist/index.js';
import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';
import { Prisma } from '../client/create-prisma-client.js';
import { fromIso, toIso } from '../mappers/domain-mappers.js';
import { persistenceValidation } from '../errors/persistence-errors.js';

type Client = DbClient | DbTransaction;

type SendSource =
  | { communicationEventId: string; conversationRequestId?: never }
  | { conversationRequestId: string; communicationEventId?: never };

export interface EmailIntelligenceSendRecord {
  id: string;
  organizationId: string;
  communicationEventId: string | null;
  conversationRequestId: string | null;
  communicationAccountId: string;
  kind: EmailIntelligenceSendKind;
  status: EmailIntelligenceSendStatus;
  idempotencyKey: string;
  requestFingerprint: string;
  providerMessageId: string | null;
  providerThreadId: string | null;
  failureCode: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapSend(row: {
  id: string;
  organizationId: string;
  communicationEventId: string | null;
  conversationRequestId: string | null;
  communicationAccountId: string;
  kind: string;
  status: string;
  idempotencyKey: string;
  requestFingerprint: string;
  providerMessageId: string | null;
  providerThreadId: string | null;
  failureCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}): EmailIntelligenceSendRecord {
  if (!isEmailIntelligenceSendKind(row.kind) || !isEmailIntelligenceSendStatus(row.status)) {
    throw persistenceValidation('EmailIntelligenceSend kind or status is invalid.');
  }
  return {
    id: row.id,
    organizationId: row.organizationId,
    communicationEventId: row.communicationEventId,
    conversationRequestId: row.conversationRequestId,
    communicationAccountId: row.communicationAccountId,
    kind: row.kind,
    status: row.status,
    idempotencyKey: row.idempotencyKey,
    requestFingerprint: row.requestFingerprint,
    providerMessageId: row.providerMessageId,
    providerThreadId: row.providerThreadId,
    failureCode: row.failureCode,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function getEmailIntelligenceSendByIdempotencyKey(
  db: Client,
  organizationId: string,
  idempotencyKey: string,
): Promise<EmailIntelligenceSendRecord | null> {
  const row = await db.emailIntelligenceSend.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId,
        idempotencyKey,
      },
    },
  });
  return row ? mapSend(row) : null;
}

export async function findUnresolvedEmailIntelligenceSend(
  db: Client,
  input: SendSource & { organizationId: string; kind: EmailIntelligenceSendKind },
): Promise<EmailIntelligenceSendRecord | null> {
  if (!isEmailIntelligenceSendKind(input.kind)) {
    throw persistenceValidation('EmailIntelligenceSend kind is invalid.');
  }
  const row = await db.emailIntelligenceSend.findFirst({
    where: {
      organizationId: input.organizationId,
      communicationEventId: input.communicationEventId ?? null,
      conversationRequestId: input.conversationRequestId ?? null,
      kind: input.kind,
      status: { in: ['pending', 'ambiguous'] },
    },
    orderBy: { createdAt: 'desc' },
  });
  return row ? mapSend(row) : null;
}

export type EmailIntelligenceSendClaim =
  | { outcome: 'created'; send: EmailIntelligenceSendRecord }
  | { outcome: 'existing'; send: EmailIntelligenceSendRecord }
  | { outcome: 'unresolved'; send: EmailIntelligenceSendRecord };

/**
 * Serialize send claims for one organization, event, and kind, then insert a pending row.
 * The advisory lock covers the unresolved check and the insert, so two requests with
 * different Idempotency-Keys cannot both start a send.
 */
export async function claimEmailIntelligenceSend(
  db: DbClient,
  input: SendSource & {
    id: string;
    organizationId: string;
    communicationAccountId: string;
    kind: EmailIntelligenceSendKind;
    idempotencyKey: string;
    requestFingerprint: string;
    createdAt: string;
  },
): Promise<EmailIntelligenceSendClaim> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${input.organizationId}), hashtext(${`${input.communicationEventId ?? input.conversationRequestId}:${input.kind}`}))`,
    );
    const unresolved = await findUnresolvedEmailIntelligenceSend(tx, {
      organizationId: input.organizationId,
      ...(input.conversationRequestId !== undefined
        ? { conversationRequestId: input.conversationRequestId }
        : { communicationEventId: input.communicationEventId! }),
      kind: input.kind,
    });
    if (unresolved) {
      return { outcome: 'unresolved', send: unresolved };
    }
    const existing = await getEmailIntelligenceSendByIdempotencyKey(
      tx,
      input.organizationId,
      input.idempotencyKey,
    );
    if (existing) {
      return { outcome: 'existing', send: existing };
    }
    const send = await createEmailIntelligenceSend(tx, input);
    return { outcome: 'created', send };
  });
}

export async function createEmailIntelligenceSend(
  db: Client,
  input: SendSource & {
    id: string;
    organizationId: string;
    communicationAccountId: string;
    kind: EmailIntelligenceSendKind;
    idempotencyKey: string;
    requestFingerprint: string;
    createdAt: string;
  },
): Promise<EmailIntelligenceSendRecord> {
  if (!isEmailIntelligenceSendKind(input.kind)) {
    throw persistenceValidation('EmailIntelligenceSend kind is invalid.');
  }
  const createdAt = fromIso(input.createdAt);
  if (!createdAt) {
    throw persistenceValidation('EmailIntelligenceSend createdAt is invalid.');
  }
  const row = await db.emailIntelligenceSend.create({
    data: {
      id: input.id,
      organizationId: input.organizationId,
      communicationEventId: input.communicationEventId ?? null,
      conversationRequestId: input.conversationRequestId ?? null,
      communicationAccountId: input.communicationAccountId,
      kind: input.kind,
      status: 'pending',
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      createdAt,
      updatedAt: createdAt,
    },
  });
  return mapSend(row);
}

export async function settleEmailIntelligenceSend(
  db: Client,
  input: {
    organizationId: string;
    id: string;
    status: Exclude<EmailIntelligenceSendStatus, 'pending'>;
    providerMessageId?: string | null;
    providerThreadId?: string | null;
    failureCode?: string | null;
    updatedAt: string;
  },
): Promise<EmailIntelligenceSendRecord> {
  if (!isEmailIntelligenceSendStatus(input.status)) {
    throw persistenceValidation('EmailIntelligenceSend settlement status is invalid.');
  }
  const updatedAt = fromIso(input.updatedAt);
  if (!updatedAt) {
    throw persistenceValidation('EmailIntelligenceSend updatedAt is invalid.');
  }
  const existing = await db.emailIntelligenceSend.findFirst({
    where: { id: input.id, organizationId: input.organizationId },
  });
  if (!existing) {
    throw persistenceValidation('EmailIntelligenceSend record not found.');
  }
  const row = await db.emailIntelligenceSend.update({
    where: { id: existing.id },
    data: {
      status: input.status,
      providerMessageId: input.providerMessageId ?? existing.providerMessageId,
      providerThreadId: input.providerThreadId ?? existing.providerThreadId,
      failureCode: input.failureCode ?? null,
      updatedAt,
    },
  });
  return mapSend(row);
}
