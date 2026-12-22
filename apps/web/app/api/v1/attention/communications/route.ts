import { NextResponse } from 'next/server';
import { runOwnerInterpretationRoute } from '@/lib/interpretation/route-context';
import {
  isCommunicationsAttentionEnabled,
  listOwnerCommunicationsAttention,
} from '@/lib/attention/communications-service';
import { jsonErrorResponse } from '@/lib/auth/http';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/v1/attention/communications
 *
 * Shared Email + Messages attention list. Available when either intelligence
 * flag is exactly "true". Does not send.
 */
export async function GET(request: Request) {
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
    const page = await listOwnerCommunicationsAttention({
      owner: ctx.owner,
      db: ctx.db,
      now: ctx.now,
      requestId: ctx.requestId,
    });
    return NextResponse.json(page, { headers: NO_STORE });
  });
}
