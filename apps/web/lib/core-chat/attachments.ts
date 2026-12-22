/** Desktop /core attachment picker limits. The server remains the authority. */

export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;
export const ATTACHMENTS_PER_TURN_MAX = 10;
export const ATTACHMENT_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,application/pdf,.jpg,.jpeg,.png,.webp,.heic,.pdf';

const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
]);

export function isAllowedAttachment(file: File): boolean {
  if (file.size <= 0 || file.size > ATTACHMENT_MAX_BYTES) return false;
  if (ALLOWED_TYPES.has(file.type)) return true;
  const name = file.name.toLowerCase();
  return (
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png') ||
    name.endsWith('.webp') ||
    name.endsWith('.heic') ||
    name.endsWith('.pdf')
  );
}

export function attachmentPickError(file: File): string | null {
  if (file.size <= 0) return 'That file is empty.';
  if (file.size > ATTACHMENT_MAX_BYTES) return 'Each file must be 4 MB or smaller.';
  if (!isAllowedAttachment(file)) return 'Attach a photo or a PDF.';
  return null;
}
