import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { prepareOwnerEmailIntelligenceReply } from '@/lib/gmail/email-intelligence-compose-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';
import { GmailRequestError } from '@/lib/gmail/errors';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function ctxOf(ctx: {
  owner: Parameters<typeof prepareOwnerEmailIntelligenceReply>[0]['owner'];
  db: Parameters<typeof prepareOwnerEmailIntelligenceReply>[0]['db'];
  now: string;
  requestId: string;
}) {
  return { owner: ctx.owner, db: ctx.db, now: ctx.now, requestId: ctx.requestId };
}

/**
 * GET /api/v1/gmail/intelligence/review/{eventId}/suggested-reply
 *
 * Returns an editable suggested reply. Never sends.
 */
export async function GET(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  const { eventId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    const prepared = await prepareOwnerEmailIntelligenceReply(ctxOf(ctx), {
      communicationEventId: eventId,
    });
    return NextResponse.json(prepared, { headers: NO_STORE });
  });
}

/**
 * POST /api/v1/gmail/intelligence/review/{eventId}/suggested-reply
 *
 * Regenerates a suggested reply from an Owner instruction. Never sends.
 */
export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  const { eventId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    let instruction: string | null = null;
    try {
      const body = (await request.json()) as { instruction?: unknown };
      if (body && typeof body === 'object' && typeof body.instruction === 'string') {
        instruction = body.instruction;
      }
    } catch {
      throw new GmailRequestError('validation', 'Suggested-reply body must be JSON.');
    }
    const prepared = await prepareOwnerEmailIntelligenceReply(ctxOf(ctx), {
      communicationEventId: eventId,
      instruction,
    });
    return NextResponse.json(prepared, { headers: NO_STORE });
  });
}
