import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { sendOwnerEmailIntelligenceForward } from '@/lib/gmail/email-intelligence-compose-service';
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
 * POST /api/v1/gmail/intelligence/review/{eventId}/forward
 *
 * Sends an Owner-reviewed forward. Invoice forwards use the same explicit send.
 * Never sends automatically.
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
      throw new GmailRequestError('validation', 'Forward body must be JSON.');
    }
    if (!body || typeof body !== 'object') {
      throw new GmailRequestError('validation', 'Forward body must be JSON.');
    }
    const record = body as {
      kind?: unknown;
      recipientEmail?: unknown;
      ownerIntro?: unknown;
      suggestedIntro?: unknown;
    };
    if (typeof record.recipientEmail !== 'string' || typeof record.ownerIntro !== 'string') {
      throw new GmailRequestError('validation', 'recipientEmail and ownerIntro are required.');
    }
    const sent = await sendOwnerEmailIntelligenceForward(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      {
        communicationEventId: eventId,
        kind: record.kind === 'invoice_forward' ? 'invoice_forward' : 'forward',
        recipientEmail: record.recipientEmail,
        ownerIntro: record.ownerIntro,
        suggestedIntro: typeof record.suggestedIntro === 'string' ? record.suggestedIntro : null,
        idempotencyKey: idempotency.value,
      },
    );
    return NextResponse.json(sent, { headers: NO_STORE });
  });
}
