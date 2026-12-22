import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { prepareOwnerEmailIntelligenceForward } from '@/lib/gmail/email-intelligence-compose-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';
import { GmailRequestError } from '@/lib/gmail/errors';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * POST /api/v1/gmail/intelligence/review/{eventId}/forward/prepare
 *
 * Prepares an Owner-reviewed forward, including invoice forwards. Never sends.
 */
export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  const { eventId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new GmailRequestError('validation', 'Forward prepare body must be JSON.');
    }
    if (!body || typeof body !== 'object') {
      throw new GmailRequestError('validation', 'Forward prepare body must be JSON.');
    }
    const record = body as {
      kind?: unknown;
      recipientEmail?: unknown;
      ownerIntro?: unknown;
    };
    const prepared = await prepareOwnerEmailIntelligenceForward(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      {
        communicationEventId: eventId,
        kind: record.kind === 'invoice_forward' ? 'invoice_forward' : 'forward',
        recipientEmail: typeof record.recipientEmail === 'string' ? record.recipientEmail : null,
        ownerIntro: typeof record.ownerIntro === 'string' ? record.ownerIntro : null,
      },
    );
    return NextResponse.json(prepared, { headers: NO_STORE });
  });
}
