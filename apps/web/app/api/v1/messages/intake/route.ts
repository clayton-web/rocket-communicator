import { NextResponse } from 'next/server';
import {
  parseIdempotencyKey,
  readJsonBody,
  requireJsonContentType,
  requireObjectBody,
} from '@/lib/http/request';
import { runOwnerInterpretationRoute } from '@/lib/interpretation/route-context';
import {
  isMessagesIntelligenceEnabled,
  messagesIntelligenceUnavailableResponse,
} from '@/lib/messages/intelligence-config';
import { persistMessagesIntelligenceIntake } from '@/lib/messages/intake-service';
import { parseMessagesIntakeBody } from '@/lib/messages/validate-intake-body';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * POST /api/v1/messages/intake
 *
 * Automatic Messages Intelligence intake. Unavailable unless
 * ENABLE_MESSAGES_INTELLIGENCE is exactly "true". Does not interpret, create
 * Tasks, or send messages. Manual D181 Review stays on POST /messages/reviews.
 */
export async function POST(request: Request) {
  if (!isMessagesIntelligenceEnabled()) {
    return messagesIntelligenceUnavailableResponse();
  }
  return runOwnerInterpretationRoute(request, async (ctx) => {
    const contentType = requireJsonContentType(request);
    if (!contentType.ok) {
      return withNoStore(contentType.response);
    }

    const idempotency = parseIdempotencyKey(request);
    if (!idempotency.ok) {
      return withNoStore(idempotency.response);
    }
    void idempotency.value;

    const json = await readJsonBody(request);
    if (!json.ok) {
      return withNoStore(json.response);
    }
    const object = requireObjectBody(json.body);
    if (!object.ok) {
      return withNoStore(object.response);
    }
    const body = parseMessagesIntakeBody(object.value);
    if (!body.ok) {
      return withNoStore(body.response);
    }

    const result = await persistMessagesIntelligenceIntake(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      body.value,
    );

    return NextResponse.json(result, { status: 200, headers: NO_STORE });
  });
}

function withNoStore(response: Response): Response {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
