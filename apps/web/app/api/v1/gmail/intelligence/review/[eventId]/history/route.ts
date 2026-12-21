import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { listOwnerEmailIntelligenceHistory } from '@/lib/gmail/email-intelligence-review-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/v1/gmail/intelligence/review/{eventId}/history
 *
 * Stored thread messages sharing providerThreadId. Excerpt text is returned only while the
 * 7-day temporary excerpt is still live. Full bodies are never stored or returned.
 */
export async function GET(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  const { eventId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    const history = await listOwnerEmailIntelligenceHistory(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      eventId,
    );
    return NextResponse.json(history, { headers: NO_STORE });
  });
}
