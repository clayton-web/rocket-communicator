import { coreErrorResponse, requireCoreOwner, withCoreRouteLog } from '@/lib/core/http';
import { jsonErrorResponse } from '@/lib/auth/http';
import { ASK_MESSAGE_MAX } from '@/lib/core/ask';
import { performTurn, type TurnKind } from '@/lib/core/turn-service';

const KINDS = new Set<TurnKind>(['run', 'report', 'cancel', 'ask']);
const REQUEST_ID_MAX = 64;

export async function POST(request: Request) {
  return withCoreRouteLog('core.turns', request, () => handleTurn(request));
}

async function handleTurn(request: Request): Promise<Response> {
  const owner = await requireCoreOwner();
  if (owner instanceof Response) {
    return owner;
  }

  let body: {
    idempotencyKey?: unknown;
    kind?: unknown;
    targetUrl?: unknown;
    parentRequestId?: unknown;
    from?: unknown;
    to?: unknown;
    capabilityId?: unknown;
    objective?: unknown;
    message?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonErrorResponse('VALIDATION_ERROR', 'Request body must be JSON.', 400);
  }

  if (typeof body.idempotencyKey !== 'string' || body.idempotencyKey.length < 8) {
    return jsonErrorResponse('VALIDATION_ERROR', 'idempotencyKey is required.', 400);
  }
  if (typeof body.kind !== 'string' || !KINDS.has(body.kind as TurnKind)) {
    return jsonErrorResponse('VALIDATION_ERROR', 'kind must be run, report, cancel, or ask.', 400);
  }
  const kind = body.kind as TurnKind;
  if (kind === 'run' && (typeof body.targetUrl !== 'string' || body.targetUrl.length === 0)) {
    return jsonErrorResponse('VALIDATION_ERROR', 'targetUrl is required for a run.', 400);
  }
  if (
    kind === 'report' &&
    (typeof body.from !== 'string' ||
      typeof body.to !== 'string' ||
      Number.isNaN(Date.parse(body.from)) ||
      Number.isNaN(Date.parse(body.to)))
  ) {
    return jsonErrorResponse('VALIDATION_ERROR', 'from and to must be instants.', 400);
  }
  if (kind === 'ask') {
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (message.length === 0 || message.length > ASK_MESSAGE_MAX) {
      return jsonErrorResponse(
        'VALIDATION_ERROR',
        `message is required for an ask, at most ${ASK_MESSAGE_MAX} characters.`,
        400,
      );
    }
    if (
      body.parentRequestId !== undefined &&
      body.parentRequestId !== null &&
      (typeof body.parentRequestId !== 'string' ||
        body.parentRequestId.length === 0 ||
        body.parentRequestId.length > REQUEST_ID_MAX)
    ) {
      return jsonErrorResponse('VALIDATION_ERROR', 'parentRequestId must be a request id.', 400);
    }
  }

  try {
    const result = await performTurn({
      organizationId: owner.organizationId,
      actorId: owner.actorId,
      idempotencyKey: body.idempotencyKey,
      kind,
      targetUrl: typeof body.targetUrl === 'string' ? body.targetUrl : undefined,
      parentRequestId: typeof body.parentRequestId === 'string' ? body.parentRequestId : null,
      from: typeof body.from === 'string' ? body.from : undefined,
      to: typeof body.to === 'string' ? body.to : undefined,
      capabilityId:
        kind !== 'ask' && typeof body.capabilityId === 'string' && body.capabilityId.length <= 128
          ? body.capabilityId
          : undefined,
      objective:
        kind !== 'ask' && typeof body.objective === 'string' && body.objective.length <= 500
          ? body.objective
          : undefined,
      message: kind === 'ask' && typeof body.message === 'string' ? body.message : undefined,
    });
    return Response.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
