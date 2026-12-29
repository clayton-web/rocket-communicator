import 'server-only';
import { randomBytes } from 'node:crypto';
import type { DbClient } from '@aicaa/db';
import {
  DEFAULT_GMAIL_EXCERPT_RETENTION_DAYS,
  buildMessagesAttentionAuditNote,
  decideMessagesIntake,
  normalizeMessagesPhoneNumber,
  type MessagesIntakeExclusionReason,
  type OwnerActor,
} from '@aicaa/domain';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { computeGoogleMessagesSourceDedupeDigest } from '@/lib/interpretation/fingerprint';

const EXCERPT_RETENTION_MS = DEFAULT_GMAIL_EXCERPT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface MessagesIntakeContext {
  owner: OwnerActor;
  db: DbClient;
  now: string;
  requestId: string;
}

export interface MessagesIntakeResult {
  accepted: boolean;
  duplicate: boolean;
  communicationEventId: string | null;
  exclusionReason: MessagesIntakeExclusionReason | null;
}

function randomToken(): string {
  return randomBytes(12).toString('base64url');
}

function intakePurgeAt(now: string): string {
  return new Date(Date.parse(now) + EXCERPT_RETENTION_MS).toISOString();
}

function senderIdentity(senderLabel: string, senderPhone: string | null): string {
  return normalizeMessagesPhoneNumber(senderPhone) ?? senderPhone ?? senderLabel;
}

/**
 * Persist one eligible automatic Messages occurrence.
 *
 * Restricted content is refused before any write. Professional items reuse
 * CommunicationEvent, TemporaryCommunicationExcerpt, and EmailAttention.
 * Deduping is by opaque per-message `sourceOccurrenceId`, not by conversation
 * notification key, so a later message in the same thread is a new event even
 * after an earlier Attention item was dismissed. No interpretation, Task, or
 * send path is invoked.
 */
export async function persistMessagesIntelligenceIntake(
  ctx: MessagesIntakeContext,
  input: {
    sourceOccurrenceId: string;
    selectedText: string;
    observedAt: string;
    senderLabel: string;
    senderPhone: string | null;
  },
): Promise<MessagesIntakeResult> {
  const runtime = await loadDbRuntime();
  const contacts = (await runtime.listActiveRecipients(ctx.db, ctx.owner.organizationId)).map(
    (recipient) => ({
      displayName: recipient.displayName,
      phoneNormalized: recipient.phoneNormalized ?? null,
      relationshipLabel: recipient.relationshipLabel ?? null,
    }),
  );
  const decision = decideMessagesIntake({
    senderLabel: input.senderLabel,
    senderPhone: input.senderPhone,
    text: input.selectedText,
    contacts,
  });
  if (!decision.persist) {
    return {
      accepted: false,
      duplicate: false,
      communicationEventId: null,
      exclusionReason: decision.exclusionReason,
    };
  }

  const dedupeKey = computeGoogleMessagesSourceDedupeDigest({
    organizationId: ctx.owner.organizationId,
    sourceOccurrenceId: input.sourceOccurrenceId,
  });
  const created = await runtime.upsertGoogleMessagesReviewEvent(ctx.db, {
    organizationId: ctx.owner.organizationId,
    eventId: `cmsg_${randomToken()}`,
    sourceOccurrenceId: input.sourceOccurrenceId,
    dedupeKey,
    observedAt: input.observedAt,
    fromAddress: senderIdentity(input.senderLabel, input.senderPhone),
  });

  const existingExcerpt = await runtime.getTemporaryCommunicationExcerptByEventId(
    ctx.db,
    ctx.owner.organizationId,
    created.event.id,
  );
  if (
    !existingExcerpt ||
    existingExcerpt.purgedAt != null ||
    existingExcerpt.content.length === 0
  ) {
    await runtime.upsertTemporaryCommunicationExcerpt(ctx.db, {
      organizationId: ctx.owner.organizationId,
      communicationEventId: created.event.id,
      excerptId: existingExcerpt?.id ?? `exm_${randomToken()}`,
      content: input.selectedText,
      purgeAt: intakePurgeAt(ctx.now),
    });
  }

  const priorAttention = await runtime.getEmailAttentionByEventId(
    ctx.db,
    ctx.owner.organizationId,
    created.event.id,
  );
  const attention = await runtime.upsertEmailAttentionRecognition(ctx.db, {
    organizationId: ctx.owner.organizationId,
    communicationEventId: created.event.id,
    communicationAccountId: null,
    providerThreadId: created.event.providerThreadId,
    category: decision.recognition.category,
    attentionLevel: decision.recognition.attentionLevel,
    recognizedAt: ctx.now,
  });

  if (!priorAttention) {
    await runtime.createAuditEvent(ctx.db, {
      id: `ami_${randomBytes(12).toString('hex')}`.slice(0, 64),
      organizationId: ctx.owner.organizationId,
      actorKind: 'system',
      systemId: 'messages_intelligence',
      communicationEventId: created.event.id,
      action: 'messages_intelligence.attention_recognized',
      outcome: 'succeeded',
      note: buildMessagesAttentionAuditNote({
        decision: 'recognized',
        communicationEventId: created.event.id,
        category: attention.category,
        attentionLevel: attention.attentionLevel,
        state: attention.state,
        reasonCodes: decision.recognition.reasonCodes,
      }),
      requestId: ctx.requestId,
      recordedAt: ctx.now,
    });
  }

  return {
    accepted: true,
    duplicate: !created.created,
    communicationEventId: created.event.id,
    exclusionReason: null,
  };
}
