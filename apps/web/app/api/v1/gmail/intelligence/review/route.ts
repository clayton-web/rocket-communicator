import { NextResponse } from 'next/server';
import { parseLimitQuery } from '@/lib/http/request';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { listOwnerEmailIntelligenceReview } from '@/lib/gmail/email-intelligence-review-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
  isEmailIntelligenceSendEnabled,
} from '@/lib/gmail/email-intelligence-config';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/v1/gmail/intelligence/review
 *
 * Owner-authenticated Email Intelligence review list. Independent of ENABLE_GMAIL_REVIEW.
 * Unavailable unless ENABLE_EMAIL_INTELLIGENCE is exactly "true". Includes authorized
 * allow-listed non-Inbox mail. S7 GET /gmail/intake stays Inbox-only.
 */
export async function GET(request: Request) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  return runOwnerGmailRoute(request, async (ctx) => {
    const url = new URL(request.url);
    const limitParsed = parseLimitQuery(url.searchParams.get('limit'));
    if (!limitParsed.ok) {
      return withNoStore(limitParsed.response);
    }
    const page = await listOwnerEmailIntelligenceReview(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      { cursor: url.searchParams.get('cursor'), limit: limitParsed.limit },
    );
    return NextResponse.json(
      { ...page, sendingEnabled: isEmailIntelligenceSendEnabled() },
      { headers: NO_STORE },
    );
  });
}

function withNoStore(response: Response): Response {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
