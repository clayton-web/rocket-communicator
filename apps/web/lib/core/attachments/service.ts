import { createHash, randomUUID } from 'node:crypto';

import type { DbClient } from '@aicaa/db';

import {
  ATTACHMENT_LIST_MAX,
  ATTACHMENT_MAX_BYTES,
  ORGANIZATION_STORAGE_MAX_BYTES,
  UNSENT_ATTACHMENTS_MAX,
  detectContentType,
  kindOf,
  sanitizeFileName,
  type AttachmentContentType,
  type AttachmentKind,
  type AttachmentOrigin,
} from './limits';
import { storageKeyFor, type AttachmentStorage } from './storage';

export interface AttachmentActor {
  organizationId: string;
  actorId: string;
}

/** Public shape (contracts CoreAttachment). No storage key, bucket, or bytes. */
export interface AttachmentDto {
  attachmentId: string;
  kind: AttachmentKind;
  contentType: AttachmentContentType;
  byteSize: number;
  sha256: string;
  fileName: string;
  createdAt: string;
  requestId: string | null;
  origin: AttachmentOrigin;
  derivedFromAttachmentId?: string | null;
  producer?: string | null;
  available: boolean;
}

interface AttachmentRow {
  id: string;
  organizationId: string;
  actorId: string;
  requestId: string | null;
  origin: string;
  kind: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  fileName: string;
  storageKey: string;
  derivedFromId: string | null;
  producer: string | null;
  createdAt: Date;
  attachedAt: Date | null;
  removedAt: Date | null;
  purgedAt: Date | null;
}

export type AttachmentErrorCode =
  | 'TOO_LARGE'
  | 'UNSUPPORTED_TYPE'
  | 'EMPTY'
  | 'QUOTA'
  | 'NOT_FOUND'
  | 'NOT_AVAILABLE'
  | 'ALREADY_SENT'
  | 'TOO_MANY';

export class AttachmentError extends Error {
  constructor(
    readonly code: AttachmentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AttachmentError';
  }
}

export function toAttachmentDto(row: AttachmentRow): AttachmentDto {
  const dto: AttachmentDto = {
    attachmentId: row.id,
    kind: row.kind as AttachmentKind,
    contentType: row.contentType as AttachmentContentType,
    byteSize: row.byteSize,
    sha256: row.sha256,
    fileName: row.fileName,
    createdAt: row.createdAt.toISOString(),
    requestId: row.requestId,
    origin: row.origin as AttachmentOrigin,
    available: row.removedAt === null && row.purgedAt === null,
  };
  if (row.derivedFromId !== null) dto.derivedFromAttachmentId = row.derivedFromId;
  if (row.producer !== null) dto.producer = row.producer;
  return dto;
}

function liveWhere(actor: AttachmentActor) {
  return {
    organizationId: actor.organizationId,
    actorId: actor.actorId,
    removedAt: null,
    purgedAt: null,
  };
}

/**
 * Store one file privately and record it. Type is detected from the bytes. The row is
 * written only after the object is stored; if the row write fails the object is removed.
 */
export async function createAttachment(
  db: DbClient,
  storage: AttachmentStorage,
  actor: AttachmentActor,
  input: {
    bytes: Uint8Array;
    fileName: string | null;
    origin?: AttachmentOrigin;
    requestId?: string | null;
    derivedFromId?: string | null;
    producer?: string | null;
    now?: Date;
  },
): Promise<AttachmentDto> {
  if (input.bytes.length === 0) throw new AttachmentError('EMPTY', 'The file is empty.');
  if (input.bytes.length > ATTACHMENT_MAX_BYTES) {
    throw new AttachmentError('TOO_LARGE', 'The file is larger than 4 MB.');
  }
  const contentType = detectContentType(input.bytes);
  if (!contentType) {
    throw new AttachmentError(
      'UNSUPPORTED_TYPE',
      'Only JPEG, PNG, WebP, HEIC photos and PDF documents are supported.',
    );
  }
  const origin = input.origin ?? 'owner_upload';
  if (origin === 'owner_upload') {
    const unsent = await db.coreAttachment.count({
      where: { ...liveWhere(actor), requestId: null },
    });
    if (unsent >= UNSENT_ATTACHMENTS_MAX) {
      throw new AttachmentError('QUOTA', 'Too many unsent attachments. Send or remove some first.');
    }
  }
  const stored = await db.coreAttachment.aggregate({
    where: { organizationId: actor.organizationId, removedAt: null, purgedAt: null },
    _sum: { byteSize: true },
  });
  if ((stored._sum.byteSize ?? 0) + input.bytes.length > ORGANIZATION_STORAGE_MAX_BYTES) {
    throw new AttachmentError('QUOTA', 'The attachment storage allowance is used up.');
  }
  if (input.derivedFromId) {
    const source = await db.coreAttachment.findFirst({
      where: {
        id: input.derivedFromId,
        organizationId: actor.organizationId,
        actorId: actor.actorId,
      },
      select: { id: true },
    });
    if (!source) throw new AttachmentError('NOT_FOUND', 'The source attachment was not found.');
  }

  const id = `att_${randomUUID().replace(/-/g, '')}`;
  const storageKey = storageKeyFor(actor.organizationId, actor.actorId, id);
  const sha256 = createHash('sha256').update(input.bytes).digest('hex');
  const now = input.now ?? new Date();
  await storage.put(storageKey, input.bytes, contentType);
  try {
    const row = await db.coreAttachment.create({
      data: {
        id,
        organizationId: actor.organizationId,
        actorId: actor.actorId,
        requestId: input.requestId ?? null,
        attachedAt: input.requestId ? now : null,
        origin,
        kind: kindOf(contentType),
        contentType,
        byteSize: input.bytes.length,
        sha256,
        fileName: sanitizeFileName(input.fileName, contentType),
        storageKey,
        derivedFromId: input.derivedFromId ?? null,
        producer: origin === 'assistant_result' ? (input.producer ?? null) : null,
        createdAt: now,
      },
    });
    return toAttachmentDto(row);
  } catch (error) {
    await storage.remove([storageKey]).catch(() => undefined);
    throw error;
  }
}

/** One request's attachments (requestId given) or the unsent ones (null). Actor-scoped. */
export async function listAttachments(
  db: DbClient,
  actor: AttachmentActor,
  requestId: string | null,
): Promise<AttachmentDto[]> {
  const rows = await db.coreAttachment.findMany({
    where:
      requestId === null
        ? { ...liveWhere(actor), requestId: null }
        : { organizationId: actor.organizationId, actorId: actor.actorId, requestId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: ATTACHMENT_LIST_MAX,
  });
  return rows.map(toAttachmentDto);
}

/** Another actor's attachment, in the same organization or not, is not found. */
export async function getAttachment(
  db: DbClient,
  actor: AttachmentActor,
  attachmentId: string,
): Promise<AttachmentDto | null> {
  const row = await db.coreAttachment.findFirst({
    where: { id: attachmentId, organizationId: actor.organizationId, actorId: actor.actorId },
  });
  return row ? toAttachmentDto(row) : null;
}

/** Attachments for several requests at once, for the conversation read. */
export async function attachmentsByRequest(
  db: DbClient,
  actor: AttachmentActor,
  requestIds: readonly string[],
): Promise<Map<string, AttachmentDto[]>> {
  const out = new Map<string, AttachmentDto[]>();
  if (requestIds.length === 0) return out;
  const rows = await db.coreAttachment.findMany({
    where: {
      organizationId: actor.organizationId,
      actorId: actor.actorId,
      requestId: { in: [...requestIds] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const row of rows) {
    const list = out.get(row.requestId as string) ?? [];
    list.push(toAttachmentDto(row));
    out.set(row.requestId as string, list);
  }
  return out;
}

/**
 * Checks before a turn is recorded: every id is the actor's, still available, and either
 * unsent or already sent with the request this idempotency key names (a replay).
 */
export async function checkAttachmentsForTurn(
  db: DbClient,
  actor: AttachmentActor,
  attachmentIds: readonly string[],
  idempotencyKey: string,
): Promise<void> {
  if (attachmentIds.length === 0) return;
  const rows = await db.coreAttachment.findMany({
    where: {
      id: { in: [...attachmentIds] },
      organizationId: actor.organizationId,
      actorId: actor.actorId,
    },
  });
  if (rows.length !== new Set(attachmentIds).size) {
    throw new AttachmentError('NOT_FOUND', 'An attachment was not found.');
  }
  let replayRequestId: string | null | undefined;
  for (const row of rows) {
    if (row.removedAt !== null || row.purgedAt !== null) {
      throw new AttachmentError('NOT_AVAILABLE', 'An attachment is no longer available.');
    }
    if (row.requestId === null) continue;
    if (replayRequestId === undefined) {
      const replay = await db.coreRequest.findFirst({
        where: { organizationId: actor.organizationId, idempotencyKey },
        select: { id: true },
      });
      replayRequestId = replay?.id ?? null;
    }
    if (row.requestId !== replayRequestId) {
      throw new AttachmentError(
        'ALREADY_SENT',
        'An attachment was already sent with another turn.',
      );
    }
  }
}

/**
 * Associate unsent attachments with the recorded request. Idempotent: ids already on this
 * request are left as they are. Only rows still unsent and available are changed.
 */
export async function associateAttachments(
  db: DbClient,
  actor: AttachmentActor,
  requestId: string,
  attachmentIds: readonly string[],
  now: Date = new Date(),
): Promise<number> {
  if (attachmentIds.length === 0) return 0;
  const result = await db.coreAttachment.updateMany({
    where: { ...liveWhere(actor), id: { in: [...attachmentIds] }, requestId: null },
    data: { requestId, attachedAt: now },
  });
  const onRequest = await db.coreAttachment.count({
    where: { ...liveWhere(actor), id: { in: [...attachmentIds] }, requestId },
  });
  if (onRequest !== new Set(attachmentIds).size) {
    throw new AttachmentError('ALREADY_SENT', 'An attachment was sent with another turn.');
  }
  return result.count;
}
