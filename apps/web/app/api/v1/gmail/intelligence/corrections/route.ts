import { NextResponse } from 'next/server';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { correctOwnerEmailIntelligenceClassification } from '@/lib/gmail/email-intelligence-review-service';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';
import { GmailRequestError } from '@/lib/gmail/errors';
import type { EmailAttentionCategory, EmailAttentionLevel } from '@aicaa/domain';

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * POST /api/v1/gmail/intelligence/corrections
 *
 * Records an Owner category/level correction and a minimized audit note.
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
      throw new GmailRequestError('validation', 'Correction body must be JSON.');
    }
    if (!body || typeof body !== 'object') {
      throw new GmailRequestError('validation', 'Correction body must be JSON.');
    }
    const record = body as {
      communicationEventId?: unknown;
      category?: unknown;
      attentionLevel?: unknown;
    };
    if (
      typeof record.communicationEventId !== 'string' ||
      record.communicationEventId.length === 0
    ) {
      throw new GmailRequestError('validation', 'communicationEventId is required.');
    }
    if (typeof record.category !== 'string' || typeof record.attentionLevel !== 'string') {
      throw new GmailRequestError('validation', 'category and attentionLevel are required.');
    }
    const attention = await correctOwnerEmailIntelligenceClassification(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      {
        communicationEventId: record.communicationEventId,
        category: record.category as EmailAttentionCategory,
        attentionLevel: record.attentionLevel as EmailAttentionLevel,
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
