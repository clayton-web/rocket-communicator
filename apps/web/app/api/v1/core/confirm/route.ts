import { jsonErrorResponse } from '@/lib/auth/http';
import { coreErrorResponse, requireCoreOwner, unusedUntilAgentResponse } from '@/lib/core/http';
import { confirmTurn } from '@/lib/core/turn-service';

export async function POST(request?: Request) {
  const owner = await requireCoreOwner();
  if (owner instanceof Response) {
    return owner;
  }
  if (!request) {
    return unusedUntilAgentResponse();
  }
  let body: { approvalId?: unknown; actionHash?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonErrorResponse('VALIDATION_ERROR', 'Request body must be JSON.', 400);
  }
  if (typeof body.approvalId !== 'string' || typeof body.actionHash !== 'string') {
    return jsonErrorResponse('VALIDATION_ERROR', 'approvalId and actionHash are required.', 400);
  }
  try {
    const result = await confirmTurn(owner, {
      approvalId: body.approvalId,
      actionHash: body.actionHash,
    });
    if ('conflict' in result) {
      return jsonErrorResponse('INVALID_STATE_TRANSITION', 'Approval was not confirmed.', 409);
    }
    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
