import { getDb } from '@/lib/db/server';
import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner, withCoreRouteLog } from '@/lib/core/http';
import { attachmentsGate, isAttachmentId } from '@/lib/core/attachments/http';
import { getAttachment } from '@/lib/core/attachments/service';

/** One attachment's metadata. Another actor's attachment is not found. */
export async function GET(
  request: Request,
  context: { params: Promise<{ attachmentId: string }> },
) {
  return withCoreRouteLog('core.attachments.get', request, async () => {
    const owner = await requireCoreOwner();
    if (owner instanceof Response) return owner;
    const storage = attachmentsGate();
    if (storage instanceof Response) return storage;
    const { attachmentId } = await context.params;
    if (!isAttachmentId(attachmentId)) {
      return jsonErrorResponse('NOT_FOUND', 'Attachment was not found.', 404);
    }
    try {
      const found = await getAttachment(await getDb(), owner, attachmentId);
      if (!found) return jsonErrorResponse('NOT_FOUND', 'Attachment was not found.', 404);
      return Response.json(found);
    } catch (error) {
      return coreErrorResponse(error);
    }
  });
}
