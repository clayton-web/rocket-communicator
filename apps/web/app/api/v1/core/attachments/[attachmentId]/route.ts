import { getDb } from '@/lib/db/server';
import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner, withCoreRouteLog } from '@/lib/core/http';
import {
  attachmentErrorResponse,
  attachmentsGate,
  isAttachmentId,
} from '@/lib/core/attachments/http';
import {
  AttachmentError,
  deleteAttachment,
  getAttachmentDetail,
} from '@/lib/core/attachments/service';

type Context = { params: Promise<{ attachmentId: string }> };

async function handle(
  request: Request,
  context: Context,
  operation: 'get' | 'delete',
): Promise<Response> {
  return withCoreRouteLog(`core.attachments.${operation}`, request, async () => {
    const owner = await requireCoreOwner();
    if (owner instanceof Response) return owner;
    const storage = attachmentsGate();
    if (storage instanceof Response) return storage;
    const { attachmentId } = await context.params;
    if (!isAttachmentId(attachmentId)) {
      return jsonErrorResponse('NOT_FOUND', 'Attachment was not found.', 404);
    }
    try {
      const db = await getDb();
      const result =
        operation === 'get'
          ? await getAttachmentDetail(db, storage, owner, attachmentId)
          : await deleteAttachment(db, storage, owner, attachmentId);
      if (!result) return jsonErrorResponse('NOT_FOUND', 'Attachment was not found.', 404);
      return Response.json(result, {
        headers: operation === 'get' ? { 'cache-control': 'no-store' } : undefined,
      });
    } catch (error) {
      if (error instanceof AttachmentError) return attachmentErrorResponse(error);
      return coreErrorResponse(error);
    }
  });
}

/** Metadata plus a short-lived signed link while available. Another actor's is not found. */
export async function GET(request: Request, context: Context) {
  return handle(request, context, 'get');
}

/** Owner delete of the stored bytes. Idempotent; refused while the request is on hold. */
export async function DELETE(request: Request, context: Context) {
  return handle(request, context, 'delete');
}
