import { jsonErrorResponse, unauthorizedResponse } from '@/lib/auth/http';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { requireOwnerSession } from '@/lib/auth/require-owner';
import {
  createRequestId,
  elapsedMs,
  emitOperationalLog,
  logOperationalFailure,
  monotonicNowMs,
  runWithRequestContext,
  toSafeRouteTemplate,
} from '@/lib/observability';

import { isCoreEnabled } from './flag';
import {
  CoreCoordinationError,
  CoreDisabledError,
  CoreParentNotFoundError,
  CoreRequestFinishedError,
  CoreRequestNotFoundError,
} from './turn-service';

/** Cancel on a finished request. Android rc3 shows this message as the status line. */
export function alreadyTerminalMessage(targetStatus: string): string {
  if (targetStatus === 'completed') {
    return 'That request already completed. There is nothing to cancel.';
  }
  if (targetStatus === 'failed') {
    return 'That request already failed. There is nothing to cancel.';
  }
  return 'That request already ended and its outcome is uncertain. There is nothing to cancel.';
}

export function coreDisabledResponse(): Response {
  return jsonErrorResponse('FORBIDDEN', 'Core is off.', 403);
}

export async function requireCoreOwner(): Promise<
  Response | { organizationId: string; actorId: string }
> {
  if (!isCoreEnabled()) {
    return coreDisabledResponse();
  }
  const session = await requireOwnerSession();
  if (!session) {
    return unauthorizedResponse();
  }
  return { organizationId: session.organizationId, actorId: session.ownerId };
}

export async function coreErrorResponse(error: unknown): Promise<Response> {
  if (error instanceof CoreDisabledError) {
    return coreDisabledResponse();
  }
  if (error instanceof CoreRequestFinishedError) {
    return jsonErrorResponse('ALREADY_TERMINAL', alreadyTerminalMessage(error.targetStatus), 409);
  }
  if (error instanceof CoreRequestNotFoundError) {
    return jsonErrorResponse('NOT_FOUND', error.message, 404);
  }
  if (error instanceof CoreParentNotFoundError) {
    return jsonErrorResponse('NOT_FOUND', 'Parent request was not found.', 404);
  }
  if (error instanceof CoreCoordinationError) {
    return jsonErrorResponse('INVALID_STATE_TRANSITION', 'Coordinator refused the turn.', 409);
  }
  const { isPersistenceError } = await loadDbRuntime();
  if (isPersistenceError(error)) {
    if (error.code === 'IDEMPOTENCY_KEY_CONFLICT') {
      return jsonErrorResponse('IDEMPOTENCY_KEY_CONFLICT', error.message, 409);
    }
    if (error.code === 'NOT_FOUND') {
      return jsonErrorResponse('NOT_FOUND', error.message, 404);
    }
    if (error.code === 'DOMAIN_CONFLICT') {
      return jsonErrorResponse('INVALID_STATE_TRANSITION', error.message, 409);
    }
    if (error.code === 'VALIDATION') {
      return jsonErrorResponse('VALIDATION_ERROR', error.message, 400);
    }
  }
  throw error;
}

function outcomeFor(status: number): 'ok' | 'rejected' | 'error' {
  if (status >= 500) return 'error';
  return status >= 400 ? 'rejected' : 'ok';
}

/**
 * Server-side structured log for every Core route call, successful ones included
 * (G3 evidence gap). Same privacy-safe `operation_timing` record as the owner task
 * routes: operation, route template, duration and outcome only. No body, ids or text.
 */
export async function withCoreRouteLog(
  operation: string,
  request: Request | undefined,
  handler: () => Promise<Response>,
): Promise<Response> {
  let routeTemplate: string | undefined;
  try {
    routeTemplate = request ? toSafeRouteTemplate(new URL(request.url).pathname) : undefined;
  } catch {
    routeTemplate = undefined;
  }
  return runWithRequestContext(
    { requestId: createRequestId(), routeTemplate, operation, correlationId: null },
    async () => {
      const started = monotonicNowMs();
      try {
        const response = await handler();
        const outcome = outcomeFor(response.status);
        emitOperationalLog({
          event: 'operation_timing',
          level: outcome === 'error' ? 'error' : 'info',
          operation,
          routeTemplate,
          durationMs: elapsedMs(started),
          outcome,
        });
        return response;
      } catch (error) {
        logOperationalFailure(error, { routePathname: routeTemplate, operation });
        emitOperationalLog({
          event: 'operation_timing',
          level: 'error',
          operation,
          routeTemplate,
          durationMs: elapsedMs(started),
          outcome: 'error',
        });
        throw error;
      }
    },
  );
}

export function unusedUntilAgentResponse(): Response {
  return jsonErrorResponse(
    'INVALID_STATE_TRANSITION',
    'Confirm and reject are unused until WP-AGENT-1.',
    409,
  );
}
