import { getDb } from '@/lib/db/server';
import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner, withCoreRouteLog } from '@/lib/core/http';
import { readConversationPage } from '@/lib/core/turn-service';
import { isAttachmentsEnabled } from '@/lib/core/attachments/http';
import { attachmentsByRequest } from '@/lib/core/attachments/service';

const ID = /^[A-Za-z0-9_.:~-]{1,64}$/;

/**
 * Conversation history: the thread ending at `requestId`, newest first, scoped
 * to the signed-in owner. Pass `nextCursor` back as `cursor` for older turns.
 */
export async function GET(request: Request) {
  return withCoreRouteLog('core.conversation', request, async () => {
    const owner = await requireCoreOwner();
    if (owner instanceof Response) {
      return owner;
    }
    const params = new URL(request.url).searchParams;
    const requestId = params.get('requestId');
    const cursor = params.get('cursor');
    const limitText = params.get('limit');
    if (!requestId || !ID.test(requestId)) {
      return jsonErrorResponse('VALIDATION_ERROR', 'requestId is required.', 400);
    }
    if (cursor !== null && !ID.test(cursor)) {
      return jsonErrorResponse('VALIDATION_ERROR', 'cursor is not valid.', 400);
    }
    const limit = limitText === null ? undefined : Number(limitText);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      return jsonErrorResponse('VALIDATION_ERROR', 'limit must be a positive integer.', 400);
    }
    try {
      const db = await getDb();
      const page = await readConversationPage(db, owner, { requestId, cursor, limit });
      if (!page) {
        return jsonErrorResponse('NOT_FOUND', 'Core request was not found.', 404);
      }
      if (!isAttachmentsEnabled()) {
        return Response.json(page);
      }
      // Additive: items with attachments gain an attachments array; others are unchanged.
      const byRequest = await attachmentsByRequest(
        db,
        owner,
        page.items.map((item) => item.requestId),
      );
      return Response.json({
        ...page,
        items: page.items.map((item) => {
          const attachments = byRequest.get(item.requestId);
          if (!attachments) return item;
          const results = attachments.filter((a) => a.origin === 'assistant_result');
          return results.length > 0
            ? { ...item, attachments, resultAttachments: results }
            : { ...item, attachments };
        }),
      });
    } catch (error) {
      return coreErrorResponse(error);
    }
  });
}
