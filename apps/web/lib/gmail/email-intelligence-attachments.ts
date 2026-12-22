import 'server-only';
import type { GmailMessage, GmailMessagePart } from './gmail-api-client';

/** Max attachments listed or streamed for one Owner EI review (mirrors A5 metadata cap). */
export const EI_ATTACHMENT_MAX_ITEMS = 20;

/** Max bytes streamed for one Owner EI attachment view. */
export const EI_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

const VIEWABLE_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'text/plain',
]);

export interface EmailIntelligenceAttachmentRef {
  attachmentId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
}

/**
 * Collect attachment ids from a live Gmail message. Ids are not persisted (D071).
 * Inline parts without a filename are omitted so the Owner list stays file-oriented.
 */
export function listGmailMessageAttachments(
  message: GmailMessage,
): EmailIntelligenceAttachmentRef[] {
  const items: EmailIntelligenceAttachmentRef[] = [];

  const walk = (part: GmailMessagePart | undefined): void => {
    if (!part || items.length >= EI_ATTACHMENT_MAX_ITEMS) {
      return;
    }
    const attachmentId = part.body?.attachmentId;
    const filename = (part.filename ?? '').trim();
    if (attachmentId && filename) {
      items.push({
        attachmentId,
        filename: filename.slice(0, 255),
        mimeType: (part.mimeType ?? 'application/octet-stream').toLowerCase(),
        sizeBytes: typeof part.body?.size === 'number' ? part.body.size : null,
      });
    }
    for (const child of part.parts ?? []) {
      walk(child);
    }
  };

  walk(message.payload);
  return items;
}

export function sanitizeAttachmentFilename(filename: string): string {
  const cleaned = filename
    .replace(/[\r\n"]/g, '_')
    .replace(/[\\/]/g, '_')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 255) : 'attachment';
}

export function resolveAttachmentContentType(mimeType: string): {
  contentType: string;
  inline: boolean;
} {
  const normalized = mimeType.toLowerCase().split(';')[0]?.trim() || 'application/octet-stream';
  if (VIEWABLE_MIME_TYPES.has(normalized)) {
    return { contentType: normalized, inline: normalized !== 'application/pdf' };
  }
  return { contentType: 'application/octet-stream', inline: false };
}

export function decodeGmailAttachmentBytes(data: string): Buffer {
  return Buffer.from(data, 'base64url');
}

export function attachmentDisposition(filename: string, inline: boolean): string {
  const safe = sanitizeAttachmentFilename(filename);
  const kind = inline ? 'inline' : 'attachment';
  return `${kind}; filename="${safe}"`;
}
