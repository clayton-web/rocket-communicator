import { getDb } from '@/lib/db/server';
import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner } from '@/lib/core/http';
import { readCoreState } from '@/lib/core/turn-service';

export async function GET(request: Request) {
  const owner = await requireCoreOwner();
  if (owner instanceof Response) {
    return owner;
  }
  const requestId = new URL(request.url).searchParams.get('requestId');
  if (!requestId) {
    return jsonErrorResponse('VALIDATION_ERROR', 'requestId is required.', 400);
  }
  try {
    const db = await getDb();
    const result = await readCoreState(db, owner.organizationId, requestId);
    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
