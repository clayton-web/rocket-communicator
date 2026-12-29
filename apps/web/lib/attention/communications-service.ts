import 'server-only';
import { randomBytes } from 'node:crypto';
import type { DbClient } from '@aicaa/db';
import {
  buildEmailAttentionAuditNote,
  buildMessagesAttentionAuditNote,
  type EmailAttentionCategory,
  type EmailAttentionLevel,
  type EmailAttentionRecord,
  type EmailAttentionState,
  type OwnerActor,
  type TemporaryCommunicationExcerpt,
} from '@aicaa/domain';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { isEmailIntelligenceEnabled } from '@/lib/gmail/email-intelligence-config';
import { isMessagesIntelligenceEnabled } from '@/lib/messages/intelligence-config';

export interface OwnerCommunicationsAttentionContext {
  owner: OwnerActor;
  db: DbClient;
  now: string;
  requestId: string;
}

export type CommunicationsAttentionSource = 'gmail' | 'google_messages';

export interface CommunicationsAttentionItem {
  id: string;
  source: CommunicationsAttentionSource;
  sender: string;
  preview: string | null;
  receivedAt: string;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  state: EmailAttentionState;
  laterUntil: string | null;
}

function excerptPreview(excerpt: TemporaryCommunicationExcerpt | null, now: string): string | null {
  if (!excerpt || excerpt.purgedAt != null || excerpt.content.trim().length === 0) {
    return null;
  }
  if (Date.parse(excerpt.purgeAt) <= Date.parse(now)) {
    return null;
  }
  return excerpt.content.length > 280 ? `${excerpt.content.slice(0, 277)}...` : excerpt.content;
}

function sourceEnabled(sourceType: string): sourceType is CommunicationsAttentionSource {
  if (sourceType === 'gmail') {
    return isEmailIntelligenceEnabled();
  }
  if (sourceType === 'google_messages') {
    return isMessagesIntelligenceEnabled();
  }
  return false;
}

export function isCommunicationsAttentionEnabled(): boolean {
  return isEmailIntelligenceEnabled() || isMessagesIntelligenceEnabled();
}

/**
 * Shared Email + Messages attention list. Reuses EmailAttention state and
 * Email Intelligence resurfacing rules. Does not send mail or messages.
 */
export async function listOwnerCommunicationsAttention(
  ctx: OwnerCommunicationsAttentionContext,
): Promise<{ items: CommunicationsAttentionItem[] }> {
  const runtime = await loadDbRuntime();
  const attentionRows = await runtime.listEmailAttentionByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  const items: CommunicationsAttentionItem[] = [];

  for (const attention of attentionRows) {
    let event;
    try {
      event = await runtime.getCommunicationEventById(
        ctx.db,
        ctx.owner.organizationId,
        attention.communicationEventId,
      );
    } catch {
      continue;
    }
    if (!sourceEnabled(event.sourceType) || event.status !== 'active') {
      continue;
    }
    if (attention.state === 'dismiss') {
      continue;
    }
    if (attention.state === 'later') {
      if (!attention.laterUntil || Date.parse(attention.laterUntil) > Date.parse(ctx.now)) {
        continue;
      }
    }
    const excerpt = await runtime.getTemporaryCommunicationExcerptByEventId(
      ctx.db,
      ctx.owner.organizationId,
      event.id,
    );
    items.push({
      id: event.id,
      source: event.sourceType,
      sender: event.fromAddress || (event.sourceType === 'google_messages' ? 'Text message' : ''),
      preview:
        event.sourceType === 'gmail'
          ? (event.snippet ?? event.subject)
          : excerptPreview(excerpt, ctx.now),
      receivedAt: event.receivedAt,
      category: attention.category,
      attentionLevel: attention.attentionLevel,
      state: attention.state,
      laterUntil: attention.laterUntil,
    });
  }

  items.sort((left, right) => Date.parse(right.receivedAt) - Date.parse(left.receivedAt));
  return { items };
}

export async function recordOwnerCommunicationsAttentionDecision(
  ctx: OwnerCommunicationsAttentionContext,
  input: {
    communicationEventId: string;
    decision: EmailAttentionState;
    laterUntil?: string | null;
  },
): Promise<EmailAttentionRecord> {
  if (input.decision !== 'keep' && input.decision !== 'later' && input.decision !== 'dismiss') {
    throw Object.assign(new Error('Decision must be keep, later, or dismiss.'), {
      code: 'VALIDATION',
    });
  }
  const laterUntil =
    input.decision === 'later'
      ? (input.laterUntil ?? new Date(Date.parse(ctx.now) + 24 * 60 * 60 * 1000).toISOString())
      : null;
  if (input.decision === 'later' && (!laterUntil || !Number.isFinite(Date.parse(laterUntil)))) {
    throw Object.assign(new Error('Later requires a valid laterUntil time.'), {
      code: 'VALIDATION',
    });
  }

  const runtime = await loadDbRuntime();
  let event;
  try {
    event = await runtime.getCommunicationEventById(
      ctx.db,
      ctx.owner.organizationId,
      input.communicationEventId,
    );
  } catch {
    throw Object.assign(new Error('This communication was not found.'), { code: 'NOT_FOUND' });
  }
  if (!sourceEnabled(event.sourceType)) {
    throw Object.assign(new Error('This communication was not found.'), { code: 'NOT_FOUND' });
  }
  const existing = await runtime.getEmailAttentionByEventId(
    ctx.db,
    ctx.owner.organizationId,
    event.id,
  );
  if (!existing) {
    throw Object.assign(new Error('This communication was not found.'), { code: 'NOT_FOUND' });
  }

  return ctx.db.$transaction(async (tx) => {
    const attention = await runtime.recordEmailAttentionDecision(tx, {
      organizationId: ctx.owner.organizationId,
      communicationEventId: event.id,
      state: input.decision,
      laterUntil,
      decidedAt: ctx.now,
    });
    const note =
      event.sourceType === 'google_messages'
        ? buildMessagesAttentionAuditNote({
            decision: input.decision as 'keep' | 'later' | 'dismiss',
            communicationEventId: event.id,
            category: attention.category,
            attentionLevel: attention.attentionLevel,
            previousState: existing.state,
            state: attention.state,
            laterUntil: attention.laterUntil,
          })
        : buildEmailAttentionAuditNote({
            decision: input.decision as 'keep' | 'later' | 'dismiss',
            communicationEventId: event.id,
            providerThreadId: event.providerThreadId,
            category: attention.category,
            attentionLevel: attention.attentionLevel,
            previousState: existing.state,
            state: attention.state,
            laterUntil: attention.laterUntil,
          });
    await runtime.createAuditEvent(tx, {
      id: `aca_dec_${randomBytes(12).toString('hex')}`.slice(0, 64),
      organizationId: ctx.owner.organizationId,
      actorKind: 'owner',
      ownerId: ctx.owner.ownerId,
      communicationAccountId: event.accountId ?? undefined,
      communicationEventId: event.id,
      action:
        event.sourceType === 'google_messages'
          ? `messages_intelligence.attention_${input.decision}`
          : `email_intelligence.attention_${input.decision}`,
      outcome: 'succeeded',
      note,
      requestId: ctx.requestId,
      recordedAt: ctx.now,
    });
    return attention;
  });
}

export async function markOwnerCommunicationsAttentionShown(
  ctx: OwnerCommunicationsAttentionContext,
  communicationEventIds: readonly string[],
): Promise<void> {
  const runtime = await loadDbRuntime();
  for (const communicationEventId of communicationEventIds) {
    try {
      await runtime.markEmailAttentionShown(ctx.db, {
        organizationId: ctx.owner.organizationId,
        communicationEventId,
        shownAt: ctx.now,
      });
    } catch {
      // A missing row is ignored so a stale page cannot fail the Owner view.
    }
  }
}
