import { jsonErrorResponse, unauthorizedResponse } from '@/lib/auth/http';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { requireOwnerSession } from '@/lib/auth/require-owner';

import { isCoreEnabled } from './flag';
import { CoreCoordinationError, CoreDisabledError } from './turn-service';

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

export function unusedUntilAgentResponse(): Response {
  return jsonErrorResponse(
    'INVALID_STATE_TRANSITION',
    'Confirm and reject are unused until WP-AGENT-1.',
    409,
  );
}
