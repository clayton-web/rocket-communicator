import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { listOwnerEmailIntelligenceAttachments } from '@/lib/gmail/email-intelligence-review-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/v1/gmail/intelligence/review/{eventId}/attachments
 *
 * Read-only attachment list. Re-reads the live Gmail message; attachment ids are not stored.
 */
export async function GET(request: Request, context: { params: Promise<{ eventId: string }> }) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  const { eventId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    const items = await listOwnerEmailIntelligenceAttachments(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      eventId,
    );
    return NextResponse.json({ items }, { headers: NO_STORE });
  });
}
