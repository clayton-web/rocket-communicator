import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { sendOwnerEmailIntelligenceReply } from '@/lib/gmail/email-intelligence-compose-service';
import {
  emailIntelligenceSendDisabledResponse,
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
  isEmailIntelligenceSendEnabled,
} from '@/lib/gmail/email-intelligence-config';
import { GmailRequestError } from '@/lib/gmail/errors';
import { parseIdempotencyKey } from '@/lib/http/request';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * POST /api/v1/gmail/intelligence/review/{eventId}/reply
 *
 * Sends a reviewed, Owner-edited reply. Never sends automatically.
 */
export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  if (!isEmailIntelligenceSendEnabled()) {
    return emailIntelligenceSendDisabledResponse();
  }
  const idempotency = parseIdempotencyKey(request);
  if (!idempotency.ok) {
    return idempotency.response;
  }
  const { eventId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new GmailRequestError('validation', 'Reply body must be JSON.');
    }
    if (!body || typeof body !== 'object') {
      throw new GmailRequestError('validation', 'Reply body must be JSON.');
    }
    const record = body as {
      body?: unknown;
      suggestedBody?: unknown;
      toAddress?: unknown;
      preparedToAddress?: unknown;
    };
    if (typeof record.body !== 'string') {
      throw new GmailRequestError('validation', 'Reply body is required.');
    }
    if (typeof record.toAddress !== 'string' || typeof record.preparedToAddress !== 'string') {
      throw new GmailRequestError('validation', 'toAddress and preparedToAddress are required.');
    }
    const sent = await sendOwnerEmailIntelligenceReply(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      {
        communicationEventId: eventId,
        body: record.body,
        suggestedBody: typeof record.suggestedBody === 'string' ? record.suggestedBody : null,
        toAddress: record.toAddress,
        preparedToAddress: record.preparedToAddress,
        idempotencyKey: idempotency.value,
      },
    );
    return NextResponse.json(sent, { headers: NO_STORE });
  });
}
