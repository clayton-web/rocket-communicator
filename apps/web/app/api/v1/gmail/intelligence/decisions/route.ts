import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { recordOwnerEmailIntelligenceDecision } from '@/lib/gmail/email-intelligence-review-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';
import { GmailRequestError } from '@/lib/gmail/errors';
import type { EmailAttentionState } from '@aicaa/domain';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * POST /api/v1/gmail/intelligence/decisions
 *
 * Records Keep / Later / Dismiss for one EI review item. Minimized audit note only.
 */
export async function POST(request: Request) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  return runOwnerGmailRoute(request, async (ctx) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new GmailRequestError('validation', 'Decision body must be JSON.');
    }
    if (!body || typeof body !== 'object') {
      throw new GmailRequestError('validation', 'Decision body must be JSON.');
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
      throw new GmailRequestError('validation', 'communicationEventId is required.');
    }
    if (typeof record.decision !== 'string') {
      throw new GmailRequestError('validation', 'Decision must be keep, later, or dismiss.');
    }
    const laterUntil =
      record.laterUntil == null
        ? null
        : typeof record.laterUntil === 'string'
          ? record.laterUntil
          : null;
    if (record.laterUntil != null && laterUntil == null) {
      throw new GmailRequestError('validation', 'laterUntil must be a UTC instant.');
    }
    const attention = await recordOwnerEmailIntelligenceDecision(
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
  });
}
