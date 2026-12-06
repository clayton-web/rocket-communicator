import { coreErrorResponse, requireCoreOwner } from '@/lib/core/http';
import { jsonErrorResponse } from '@/lib/auth/http';
import { performTurn, type TurnKind } from '@/lib/core/turn-service';

const KINDS = new Set<TurnKind>(['run', 'report', 'cancel']);

export async function POST(request: Request) {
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
    return jsonErrorResponse('VALIDATION_ERROR', 'kind must be run, report, or cancel.', 400);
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
        typeof body.capabilityId === 'string' && body.capabilityId.length <= 128
          ? body.capabilityId
          : undefined,
      objective:
        typeof body.objective === 'string' && body.objective.length <= 500
          ? body.objective
          : undefined,
    });
    return Response.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
