import { getDb } from '@/lib/db/server';
import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner, withCoreRouteLog } from '@/lib/core/http';
import { CONVERSATION_LIST_MAX, listOwnerConversations } from '@/lib/core/conversations';

/**
 * Previous conversations for the signed-in owner, newest first. Each item's
 * requestId is the thread head to open with GET /api/v1/core/conversation.
 */
export async function GET(request: Request) {
  return withCoreRouteLog('core.conversations', request, async () => {
    const owner = await requireCoreOwner();
    if (owner instanceof Response) {
      return owner;
    }
    const limitText = new URL(request.url).searchParams.get('limit');
    const limit = limitText === null ? CONVERSATION_LIST_MAX : Number(limitText);
    if (!Number.isInteger(limit) || limit < 1) {
      return jsonErrorResponse('VALIDATION_ERROR', 'limit must be a positive integer.', 400);
    }
    try {
      const db = await getDb();
      return Response.json(await listOwnerConversations(db, owner, limit));
    } catch (error) {
      return coreErrorResponse(error);
    }
  });
}
