import type { DbClient } from '@aicaa/db';

import { ATTACHMENT_MAX_BYTES } from '../attachments/limits';
import { createAttachment, type AttachmentActor } from '../attachments/service';
import type { AttachmentStorage } from '../attachments/storage';
import { isConventionalPhotoEnhanceEnabled } from './flag';

export interface ConventionalPhotoEditResult {
  readonly attempted: number;
  readonly stored: number;
  readonly failed: number;
}

/**
 * Enhance each owner image on the turn and store a new assistant_result file.
 * The original attachment is only read. Returns null when the flag is off.
 */
export async function runConventionalPhotoEdit(
  db: DbClient,
  storage: AttachmentStorage,
  actor: AttachmentActor,
  input: { requestId: string; now?: Date },
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ConventionalPhotoEditResult | null> {
  if (!isConventionalPhotoEnhanceEnabled(env)) return null;

  const { enhancePhotos } = await import('@aicaa/photo-enhance');
  const rows = await db.coreAttachment.findMany({
    where: {
      organizationId: actor.organizationId,
      actorId: actor.actorId,
      requestId: input.requestId,
      origin: 'owner_upload',
      removedAt: null,
      purgedAt: null,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const images = rows.filter((row) => row.contentType.startsWith('image/'));
  const items = [];
  for (const row of images) {
    const stored = await storage.get(row.storageKey);
    if (!stored) continue;
    items.push({ id: row.id, bytes: stored.bytes, fileName: row.fileName, row });
  }

  const results = await enhancePhotos(
    items.map((item) => ({ id: item.id, bytes: item.bytes, fileName: item.fileName })),
    {
      outputAspect: 'original',
      maxBytes: ATTACHMENT_MAX_BYTES,
      format: 'jpeg',
    },
  );

  let storedCount = 0;
  let failed = 0;
  for (const result of results) {
    const source = items.find((item) => item.id === result.id);
    if (!result.ok || !source) {
      failed += 1;
      continue;
    }
    const base = source.fileName.replace(/\.[^.]+$/, '') || 'photo';
    await createAttachment(db, storage, actor, {
      bytes: result.result.bytes,
      fileName: `enhanced-${base}.jpg`,
      origin: 'assistant_result',
      requestId: input.requestId,
      derivedFromId: source.row.id,
      producer: 'photo-edit:conventional',
      now: input.now,
    });
    storedCount += 1;
  }

  return { attempted: images.length, stored: storedCount, failed };
}
