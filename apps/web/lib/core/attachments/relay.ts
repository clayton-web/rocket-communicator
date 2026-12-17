import { createHash, randomUUID } from 'node:crypto';

import type { DbClient } from '@aicaa/db';

import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_TURN_MAX,
  detectContentType,
  type AttachmentContentType,
} from './limits';
import {
  AttachmentError,
  createAttachment,
  isCapabilityName,
  type AttachmentActor,
  toAttachmentDto,
  type AttachmentDto,
} from './service';
import { assertStorageKey, type AttachmentStorage } from './storage';

/**
 * Relay file exchange (Director 8:13 PM PT: Grok Bots are the day-one execution path).
 *
 * Out: Rocket lists a turn's attachments as short-lived signed download links. Bytes never
 * go in the webhook body.
 * Back: Rocket reserves an attachment id and a one-time signed upload link for each file a
 * bot will return; the bot uploads straight to private storage; Rocket then verifies the
 * stored bytes (type, size, sha256) before the file becomes visible as an
 * assistant_result attachment on the delegating turn.
 *
 * Server-side only. Nothing here is an HTTP route: the relay submit and callback belong to
 * the G1 stream, which calls these functions. No storage credential leaves the server.
 */

/** Links handed to a bot live 15 minutes, covering relay start delays of about a minute. */
export const RELAY_LINK_TTL_SECONDS = 900;
/** A reserved return slot nobody completed expires after one hour. */
export const RELAY_RETURN_TTL_MS = 60 * 60 * 1000;

export interface RelayOutboundFile {
  attachmentId: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  fileName: string;
  url: string;
  urlExpiresAt: string;
}

/** Signed download links for every available attachment on one turn, oldest first. */
export async function relayOutboundFiles(
  db: DbClient,
  storage: AttachmentStorage,
  actor: AttachmentActor,
  requestId: string,
  now: Date = new Date(),
): Promise<RelayOutboundFile[]> {
  const rows = await db.coreAttachment.findMany({
    where: {
      organizationId: actor.organizationId,
      actorId: actor.actorId,
      requestId,
      removedAt: null,
      purgedAt: null,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: ATTACHMENTS_PER_TURN_MAX * 2,
  });
  const out: RelayOutboundFile[] = [];
  for (const row of rows) {
    const signed = await storage.signedDownloadUrl(row.storageKey, RELAY_LINK_TTL_SECONDS, now);
    out.push({
      attachmentId: row.id,
      contentType: row.contentType,
      byteSize: row.byteSize,
      sha256: row.sha256,
      fileName: row.fileName,
      url: signed.url,
      urlExpiresAt: signed.expiresAt.toISOString(),
    });
  }
  return out;
}

export interface RelayReturnSlot {
  attachmentId: string;
  uploadUrl: string;
  uploadToken: string;
  expiresAt: string;
}

function pendingKey(organizationId: string, actorId: string, attachmentId: string) {
  return `core-pending/${organizationId}/${actorId}/${attachmentId}`;
}

function finalKey(organizationId: string, actorId: string, attachmentId: string) {
  return `core/${organizationId}/${actorId}/${attachmentId}`;
}

/**
 * Reserve one returned file. The slot is an assistant_result row that stays unavailable
 * until completeRelayReturn verifies the uploaded bytes. The bot uploads to a pending key,
 * never to the final key, so it cannot replace a verified file.
 */
export async function reserveRelayReturn(
  db: DbClient,
  storage: AttachmentStorage,
  actor: AttachmentActor,
  input: {
    requestId: string;
    producer: string;
    derivedFromId?: string | null;
    fileName?: string | null;
    now?: Date;
  },
): Promise<RelayReturnSlot> {
  if (!isCapabilityName(input.producer)) {
    throw new AttachmentError('PRODUCER', 'producer must be a capability name[:bot-or-run].');
  }
  const request = await db.coreRequest.findFirst({
    where: { id: input.requestId, organizationId: actor.organizationId, actorId: actor.actorId },
    select: { id: true },
  });
  if (!request) throw new AttachmentError('NOT_FOUND', 'The request was not found.');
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
  const now = input.now ?? new Date();
  const id = `att_${randomUUID().replace(/-/g, '')}`;
  const key = pendingKey(actor.organizationId, actor.actorId, id);
  const signed = await storage.signedUploadUrl(key, Math.floor(RELAY_RETURN_TTL_MS / 1000));
  await db.coreAttachment.create({
    data: {
      id,
      organizationId: actor.organizationId,
      actorId: actor.actorId,
      requestId: input.requestId,
      attachedAt: now,
      origin: 'assistant_result',
      // Placeholder until the bytes are verified; never exposed while pending.
      kind: 'document',
      contentType: 'application/pdf',
      byteSize: 1,
      sha256: '0'.repeat(64),
      fileName: (input.fileName ?? 'returned-file').slice(0, 200),
      storageKey: key,
      derivedFromId: input.derivedFromId ?? null,
      producer: input.producer,
      createdAt: now,
    },
  });
  return {
    attachmentId: id,
    uploadUrl: signed.url,
    uploadToken: signed.token,
    expiresAt: new Date(now.getTime() + RELAY_RETURN_TTL_MS).toISOString(),
  };
}

/** A pending slot is stored under core-pending/ and is never available. */
export function isPendingReturn(row: { storageKey: string }): boolean {
  return row.storageKey.startsWith('core-pending/');
}

/**
 * Verify a bot's upload and make it visible. Checks leading bytes for an allowed type, size,
 * and the sha256 the bot reported. The verified bytes are copied to the final key and the
 * pending object removed. A failed check discards the slot.
 */
export async function completeRelayReturn(
  db: DbClient,
  storage: AttachmentStorage,
  actor: AttachmentActor,
  input: { attachmentId: string; sha256?: string | null; now?: Date },
): Promise<AttachmentDto> {
  const row = await db.coreAttachment.findFirst({
    where: {
      id: input.attachmentId,
      organizationId: actor.organizationId,
      actorId: actor.actorId,
    },
  });
  if (!row || !isPendingReturn(row)) {
    throw new AttachmentError('NOT_FOUND', 'The return slot was not found.');
  }
  const now = input.now ?? new Date();
  const discard = async (code: AttachmentError['code'], message: string) => {
    await storage.remove([row.storageKey]).catch(() => undefined);
    await db.coreAttachment.update({
      where: { id: row.id },
      data: { removedAt: now, objectRemovedAt: now },
    });
    throw new AttachmentError(code, message);
  };
  if (now.getTime() - row.createdAt.getTime() > RELAY_RETURN_TTL_MS) {
    await discard('NOT_AVAILABLE', 'The return slot expired.');
  }
  const stored = await storage.get(row.storageKey);
  if (!stored) throw new AttachmentError('NOT_AVAILABLE', 'No file was uploaded to the slot.');
  const bytes = stored.bytes;
  if (bytes.length === 0 || bytes.length > ATTACHMENT_MAX_BYTES) {
    await discard('TOO_LARGE', 'The returned file is empty or larger than 4 MB.');
  }
  const contentType = detectContentType(bytes);
  if (!contentType) {
    await discard('UNSUPPORTED_TYPE', 'The returned file type is not supported.');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (input.sha256 && input.sha256.toLowerCase() !== sha256) {
    await discard('NOT_AVAILABLE', 'The returned file does not match its reported sha256.');
  }
  const key = finalKey(actor.organizationId, actor.actorId, row.id);
  await storage.put(key, bytes, contentType as AttachmentContentType);
  await storage.remove([row.storageKey]);
  const updated = await db.coreAttachment.update({
    where: { id: row.id },
    data: {
      storageKey: key,
      contentType: contentType as string,
      kind: contentType === 'application/pdf' ? 'document' : 'image',
      byteSize: bytes.length,
      sha256,
    },
  });
  return toAttachmentDto(updated);
}

/**
 * Alternative return path: the bot sends the file inline (base64) in its callback. Same
 * checks, recorded directly as an assistant_result on the delegating turn.
 */
export async function recordInlineRelayReturn(
  db: DbClient,
  storage: AttachmentStorage,
  actor: AttachmentActor,
  input: {
    requestId: string;
    producer: string;
    bytes: Uint8Array;
    fileName?: string | null;
    derivedFromId?: string | null;
    sha256?: string | null;
  },
): Promise<AttachmentDto> {
  const request = await db.coreRequest.findFirst({
    where: { id: input.requestId, organizationId: actor.organizationId, actorId: actor.actorId },
    select: { id: true },
  });
  if (!request) throw new AttachmentError('NOT_FOUND', 'The request was not found.');
  if (input.sha256) {
    const actual = createHash('sha256').update(input.bytes).digest('hex');
    if (actual !== input.sha256.toLowerCase()) {
      throw new AttachmentError(
        'NOT_AVAILABLE',
        'The returned file does not match its reported sha256.',
      );
    }
  }
  return createAttachment(db, storage, actor, {
    bytes: input.bytes,
    fileName: input.fileName ?? null,
    origin: 'assistant_result',
    requestId: input.requestId,
    derivedFromId: input.derivedFromId ?? null,
    producer: input.producer,
  });
}

/** Remove return slots that were never completed within the slot lifetime. */
export async function expireRelayReturns(
  db: DbClient,
  storage: AttachmentStorage,
  organizationId: string,
  now: Date = new Date(),
): Promise<number> {
  const rows = await db.coreAttachment.findMany({
    where: {
      organizationId,
      storageKey: { startsWith: 'core-pending/' },
      removedAt: null,
      createdAt: { lt: new Date(now.getTime() - RELAY_RETURN_TTL_MS) },
    },
    select: { id: true, storageKey: true },
    take: 500,
  });
  for (const row of rows) {
    assertStorageKey(row.storageKey);
    await storage.remove([row.storageKey]).catch(() => undefined);
    await db.coreAttachment.update({
      where: { id: row.id },
      data: { removedAt: now, objectRemovedAt: now },
    });
  }
  return rows.length;
}
