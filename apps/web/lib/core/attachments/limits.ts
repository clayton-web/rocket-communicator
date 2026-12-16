/**
 * Core attachment limits and file-type detection. General purpose: nothing here is
 * specific to any one kind of professional work.
 */

/** Per file. Below the 4.5 MB Vercel Function request-body limit, with room for multipart framing. */
export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;
/** A request whose declared length is over this is refused before the body is read. */
export const ATTACHMENT_MAX_REQUEST_BYTES = ATTACHMENT_MAX_BYTES + 64 * 1024;
/** Matches the Android composer's picker limit (rc4 MAX_ATTACHMENTS). */
export const ATTACHMENTS_PER_TURN_MAX = 10;
/** Unsent uploads one actor may hold at once. */
export const UNSENT_ATTACHMENTS_MAX = 20;
/** Stored bytes one organization may hold, well inside the current Supabase plan. */
export const ORGANIZATION_STORAGE_MAX_BYTES = 500 * 1024 * 1024;
export const ATTACHMENT_LIST_MAX = 50;
export const FILE_NAME_MAX = 200;

export type AttachmentContentType =
  'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf';
export type AttachmentKind = 'image' | 'document';
export type AttachmentOrigin = 'owner_upload' | 'assistant_result';

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * The type is read from the file's leading bytes. The client's declared type and the
 * file name are never trusted. Returns null for anything not on the allow list.
 */
export function detectContentType(bytes: Uint8Array): AttachmentContentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    ascii(bytes, 1, 4) === 'PNG' &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 12))) {
    return 'image/heic';
  }
  if (bytes.length >= 5 && ascii(bytes, 0, 5) === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

export function kindOf(contentType: AttachmentContentType): AttachmentKind {
  return contentType === 'application/pdf' ? 'document' : 'image';
}

const EXTENSION: Record<AttachmentContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

/**
 * Display name only: never part of a storage path. Strips any directory part, control
 * and markup characters, and caps the length. Falls back to a neutral name.
 */
export function sanitizeFileName(
  raw: string | null | undefined,
  type: AttachmentContentType,
): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  const name = cleaned.length > 0 ? cleaned : `attachment.${EXTENSION[type]}`;
  return name.length > FILE_NAME_MAX ? name.slice(0, FILE_NAME_MAX) : name;
}

export const ATTACHMENT_ID = /^att_[0-9a-f]{32}$/;
