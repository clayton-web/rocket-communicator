import { jsonErrorResponse } from '@/lib/auth/http';

import { getAttachmentStorage, type AttachmentStorage } from './storage';
import { AttachmentError } from './service';
import { ATTACHMENT_ID } from './limits';

/** Attachment routes are off unless ATTACHMENTS_ENABLED=true, on top of the Core flag. */
export function isAttachmentsEnabled(): boolean {
  return process.env.ATTACHMENTS_ENABLED === 'true';
}

export function attachmentsGate(): Response | AttachmentStorage {
  if (!isAttachmentsEnabled()) {
    return jsonErrorResponse('FORBIDDEN', 'Attachments are off.', 403);
  }
  const storage = getAttachmentStorage();
  if (!storage) {
    return jsonErrorResponse(
      'DEPENDENCY_UNAVAILABLE',
      'Attachment storage is not configured.',
      503,
    );
  }
  return storage;
}

export function isAttachmentId(value: unknown): value is string {
  return typeof value === 'string' && ATTACHMENT_ID.test(value);
}

export function attachmentErrorResponse(error: AttachmentError): Response {
  switch (error.code) {
    case 'TOO_LARGE':
      return jsonErrorResponse('VALIDATION_ERROR', error.message, 413);
    case 'UNSUPPORTED_TYPE':
      return jsonErrorResponse('VALIDATION_ERROR', error.message, 415);
    case 'EMPTY':
    case 'PRODUCER':
    case 'TOO_MANY':
      return jsonErrorResponse('VALIDATION_ERROR', error.message, 400);
    case 'QUOTA':
      return jsonErrorResponse('RATE_LIMITED', error.message, 429);
    case 'NOT_FOUND':
      return jsonErrorResponse('NOT_FOUND', error.message, 404);
    case 'NOT_AVAILABLE':
    case 'ON_HOLD':
    case 'ALREADY_SENT':
      return jsonErrorResponse('DOMAIN_CONFLICT', error.message, 409);
  }
}
