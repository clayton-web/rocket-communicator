import { NextResponse } from 'next/server';
import { runOwnerInterpretationRoute } from '@/lib/interpretation/route-context';
import {
  isCommunicationsAttentionEnabled,
  recordOwnerCommunicationsAttentionDecision,
} from '@/lib/attention/communications-service';
import { jsonErrorResponse } from '@/lib/auth/http';
import type { EmailAttentionState } from '@aicaa/domain';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * POST /api/v1/attention/communications/decisions
 *
 * Keep / Later / Dismiss for one shared attention item. Reuses EmailAttention.
 */
export async function POST(request: Request) {
  if (!isCommunicationsAttentionEnabled()) {
    const response = jsonErrorResponse(
      'NOT_FOUND',
      'This application surface is unavailable.',
      404,
    );
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
  return runOwnerInterpretationRoute(request, async (ctx) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonErrorResponse('VALIDATION_ERROR', 'Decision body must be JSON.', 400);
    }
    if (!body || typeof body !== 'object') {
      return jsonErrorResponse('VALIDATION_ERROR', 'Decision body must be JSON.', 400);
    }
    const record = body as {
      communicationEventId?: unknown;
      decision?: unknown;
      laterUntil?: unknown;
    };
    if (
      typeof record.communicationEventId !== 'string' ||
      record.communicationEventId.length === 0
    ) {
      return jsonErrorResponse('VALIDATION_ERROR', 'communicationEventId is required.', 400);
    }
    if (typeof record.decision !== 'string') {
      return jsonErrorResponse(
        'VALIDATION_ERROR',
        'Decision must be keep, later, or dismiss.',
        400,
      );
    }
    const laterUntil =
      record.laterUntil == null
        ? null
        : typeof record.laterUntil === 'string'
          ? record.laterUntil
          : null;
    try {
      const attention = await recordOwnerCommunicationsAttentionDecision(
        {
          owner: ctx.owner,
          db: ctx.db,
          now: ctx.now,
          requestId: ctx.requestId,
        },
        {
          communicationEventId: record.communicationEventId,
          decision: record.decision as EmailAttentionState,
          laterUntil,
        },
      );
      return NextResponse.json(
        {
          id: attention.communicationEventId,
          state: attention.state,
          laterUntil: attention.laterUntil,
          category: attention.category,
          attentionLevel: attention.attentionLevel,
        },
        { headers: NO_STORE },
      );
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'NOT_FOUND') {
        return jsonErrorResponse('NOT_FOUND', 'This communication was not found.', 404);
      }
      if (code === 'VALIDATION') {
        return jsonErrorResponse(
          'VALIDATION_ERROR',
          error instanceof Error ? error.message : 'Request validation failed.',
          400,
        );
      }
      throw error;
    }
  });
}
