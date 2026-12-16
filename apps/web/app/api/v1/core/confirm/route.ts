import { jsonErrorResponse } from '@/lib/auth/http';
import {
  coreErrorResponse,
  requireCoreOwner,
  unusedUntilAgentResponse,
  withCoreRouteLog,
} from '@/lib/core/http';
import { decideDeliveredOwnerApproval } from '@/lib/core/s2-owner-gate';
import { confirmTurn } from '@/lib/core/turn-service';

export async function POST(request?: Request) {
  return withCoreRouteLog('core.confirm', request, () => handleConfirm(request));
}

async function handleConfirm(request?: Request): Promise<Response> {
  const owner = await requireCoreOwner();
  if (owner instanceof Response) {
    return owner;
  }
  if (!request) {
    return unusedUntilAgentResponse();
  }
  let body: {
    approvalId?: unknown;
    actionHash?: unknown;
    s2ActionId?: unknown;
    ownerPayload?: unknown;
    ownerSignature?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonErrorResponse('VALIDATION_ERROR', 'Request body must be JSON.', 400);
  }
  if (typeof body.approvalId !== 'string' || typeof body.actionHash !== 'string') {
    return jsonErrorResponse('VALIDATION_ERROR', 'approvalId and actionHash are required.', 400);
  }
  const ownerFields = [body.s2ActionId, body.ownerPayload, body.ownerSignature];
  const ownerFieldCount = ownerFields.filter((field) => field !== undefined).length;
  if (ownerFieldCount === 0) {
    return jsonErrorResponse(
      'FORBIDDEN',
      'Owner signature is required. The pinned owner key did not authorize this confirm.',
      403,
    );
  }
  if (ownerFieldCount !== 3) {
    return jsonErrorResponse(
      'VALIDATION_ERROR',
      's2ActionId, ownerPayload, and ownerSignature are required together.',
      400,
    );
  }
  if (
    typeof body.s2ActionId !== 'string' ||
    typeof body.ownerPayload !== 'string' ||
    typeof body.ownerSignature !== 'string' ||
    body.s2ActionId.length === 0 ||
    body.ownerPayload.length === 0 ||
    body.ownerSignature.length === 0
  ) {
    return jsonErrorResponse('VALIDATION_ERROR', 'Owner approval fields must be strings.', 400);
  }
  const verdict = await decideDeliveredOwnerApproval({
    organizationId: owner.organizationId,
    s2ActionId: body.s2ActionId,
    payload: body.ownerPayload,
    signatureBase64: body.ownerSignature,
    now: Date.now(),
    approvalId: body.approvalId,
    actionHash: body.actionHash,
  });
  if (!verdict.ok) {
    const message =
      verdict.reason === 'not-enrolled'
        ? 'Owner key is not enrolled.'
        : `Owner approval was rejected (${verdict.reason}).`;
    return jsonErrorResponse('INVALID_STATE_TRANSITION', message, 409);
  }
  // The owner nonce is already consumed. If confirmTurn fails, that nonce stays burned;
  // the owner re-signs. A burned nonce is a safe failure, not a recovered one.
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
