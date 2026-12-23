import 'server-only';
import { randomBytes } from 'node:crypto';
import {
  buildEmailAttentionAuditNote,
  buildEmailIntelligenceCorrectionAuditNote,
  isEmailAttentionCategory,
  isEmailAttentionLevel,
  isGmailInboxEligible,
  isGmailPersistEligible,
  normalizeEmailIntelligenceSender,
  recognizeProfessionalEmail,
  shouldSurfaceEmailAttention,
  type CommunicationEvent,
  type EmailAttentionCategory,
  type EmailAttentionLevel,
  type EmailAttentionRecord,
  type EmailAttentionState,
  type OwnerActor,
  type TemporaryCommunicationExcerpt,
} from '@aicaa/domain';
import type { DbClient } from '@aicaa/db';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { enforceExcerptRetention } from '@/lib/retention/excerpt-purge';
import { GmailRequestError } from './errors';
import { resolveGmailPersistPolicy } from './email-intelligence-config';
import {
  mapEmailIntelligenceReviewItem,
  type EmailIntelligenceHistoryMessageDto,
  type EmailIntelligenceReviewItemDto,
} from './email-intelligence-review-dto';
import { getGmailAccessToken } from './access-token';
import { CIPHERTEXT_PURPOSE, decryptToken } from './token-encryption';
import { getAttachment, getMessage } from './gmail-api-client';
import {
  decodeGmailAttachmentBytes,
  EI_ATTACHMENT_MAX_BYTES,
  listGmailMessageAttachments,
  type EmailIntelligenceAttachmentRef,
} from './email-intelligence-attachments';

export interface OwnerEmailIntelligenceContext {
  owner: OwnerActor;
  db: DbClient;
  now: string;
  requestId: string;
}

function isExcerptCurrentlyAvailable(
  excerpt: TemporaryCommunicationExcerpt | null,
  now: string,
): excerpt is TemporaryCommunicationExcerpt {
  if (excerpt == null) {
    return false;
  }
  if (excerpt.purgedAt != null) {
    return false;
  }
  if (excerpt.content.trim().length === 0) {
    return false;
  }
  return Date.parse(excerpt.purgeAt) > Date.parse(now);
}

function eventIsReviewEligible(event: CommunicationEvent, excludedSenders: Set<string>): boolean {
  if (event.sourceType !== 'gmail' || event.status !== 'active') {
    return false;
  }
  if (excludedSenders.has(event.fromAddress)) {
    return false;
  }
  return isGmailPersistEligible(event.labelIds, resolveGmailPersistPolicy());
}

export async function loadAuthorizedEvent(
  ctx: OwnerEmailIntelligenceContext,
  communicationEventId: string,
): Promise<CommunicationEvent> {
  const runtime = await loadDbRuntime();
  let event: CommunicationEvent;
  try {
    event = await runtime.getCommunicationEventById(
      ctx.db,
      ctx.owner.organizationId,
      communicationEventId,
    );
  } catch (error) {
    if (runtime.isPersistenceError(error) && error.code === 'NOT_FOUND') {
      throw new GmailRequestError('not_found', 'This Gmail message was not found.');
    }
    throw error;
  }
  const excluded = new Set(
    await runtime.listGmailExcludedSenderAddresses(ctx.db, ctx.owner.organizationId),
  );
  if (!eventIsReviewEligible(event, excluded)) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  const account = await runtime.getCommunicationAccountByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  if (!account || event.accountId !== account.id) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  return event;
}

function eventIsProfessionalReview(
  event: CommunicationEvent,
  contacts: Array<{ emailNormalized: string; relationshipLabel: string | null }>,
  excludedSenders: readonly string[],
): boolean {
  return recognizeProfessionalEmail({
    fromAddress: event.fromAddress,
    subject: event.subject,
    snippet: event.snippet,
    labelIds: event.labelIds,
    contacts,
    excludedSenders,
  }).professional;
}

/**
 * Conversation-first EI review list. Includes Inbox and allow-listed non-Inbox mail that EI
 * persisted. The main list keeps professional communications, including Urgent, Relevant, and
 * Other. Non-professional Other records stay stored and are omitted from this list. Duplicate
 * prevention uses shown markers; Later resurfaces after laterUntil or a newer stored thread
 * message. Dismiss stays hidden.
 */
export async function listOwnerEmailIntelligenceReview(
  ctx: OwnerEmailIntelligenceContext,
  query: { cursor?: string | null; limit?: number },
): Promise<{ items: EmailIntelligenceReviewItemDto[]; nextCursor: string | null }> {
  const runtime = await loadDbRuntime();
  await enforceExcerptRetention(ctx.db, ctx.now);
  const limit = Math.min(Math.max(query.limit ?? 25, 1), 100);
  const offset = decodeOffsetCursor(query.cursor);
  const excludedAddresses = await runtime.listGmailExcludedSenderAddresses(
    ctx.db,
    ctx.owner.organizationId,
  );
  const excluded = new Set(excludedAddresses);
  const contacts = (await runtime.listActiveRecipients(ctx.db, ctx.owner.organizationId)).flatMap(
    (recipient) => {
      const emailNormalized = normalizeEmailIntelligenceSender(recipient.email);
      return emailNormalized
        ? [{ emailNormalized, relationshipLabel: recipient.relationshipLabel ?? null }]
        : [];
    },
  );
  const attentionRows = await runtime.listEmailAttentionByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );

  const candidateEventIds = attentionRows
    .filter((attention) => attention.state !== 'dismiss')
    .map((attention) => attention.communicationEventId);
  const candidateThreadIds = [
    ...new Set(
      attentionRows
        .filter((attention) => attention.state !== 'dismiss')
        .map((attention) => attention.providerThreadId),
    ),
  ];
  const candidateEvents = await runtime.listCommunicationEventsByIds(
    ctx.db,
    ctx.owner.organizationId,
    candidateEventIds,
  );
  const eventsById = new Map<string, CommunicationEvent>(
    candidateEvents.map((event) => [event.id, event]),
  );
  const threadEvents = await runtime.listCommunicationEventsByProviderThreadIds(
    ctx.db,
    ctx.owner.organizationId,
    candidateThreadIds,
  );
  const threadEventsByThread = new Map<string, CommunicationEvent[]>();
  for (const threadEvent of threadEvents) {
    const existing = threadEventsByThread.get(threadEvent.providerThreadId);
    if (existing) {
      existing.push(threadEvent);
    } else {
      threadEventsByThread.set(threadEvent.providerThreadId, [threadEvent]);
    }
  }
  const threadAttentionRows = await runtime.listEmailAttentionByEventIds(
    ctx.db,
    ctx.owner.organizationId,
    threadEvents.map((threadEvent) => threadEvent.id),
  );
  const attentionByEventId = new Map<string, EmailAttentionRecord>(
    threadAttentionRows.map((attention) => [attention.communicationEventId, attention]),
  );

  const surfaced: Array<{
    event: CommunicationEvent;
    attention: EmailAttentionRecord;
    threadMessageCount: number;
  }> = [];
  const seenThreads = new Set<string>();

  for (const attention of attentionRows) {
    if (attention.state === 'dismiss') {
      continue;
    }
    if (seenThreads.has(attention.providerThreadId)) {
      continue;
    }
    const event = eventsById.get(attention.communicationEventId);
    if (!event) {
      continue;
    }
    if (!eventIsReviewEligible(event, excluded)) {
      continue;
    }
    if (!eventIsProfessionalReview(event, contacts, excludedAddresses)) {
      continue;
    }
    const eligibleThreadEvents = (
      threadEventsByThread.get(attention.providerThreadId) ?? []
    ).filter((threadEvent) => eventIsReviewEligible(threadEvent, excluded));
    if (eligibleThreadEvents.length === 0) {
      continue;
    }
    const head = eligibleThreadEvents[eligibleThreadEvents.length - 1]!;
    if (!eventIsProfessionalReview(head, contacts, excludedAddresses)) {
      seenThreads.add(attention.providerThreadId);
      continue;
    }
    const headAttention = attentionByEventId.get(head.id) ?? attention;
    const updatedAt = eligibleThreadEvents.reduce(
      (latest, threadEvent) =>
        Date.parse(threadEvent.receivedAt) > Date.parse(latest) ? threadEvent.receivedAt : latest,
      eligibleThreadEvents[0]!.receivedAt,
    );
    if (
      !shouldSurfaceEmailAttention({
        state: headAttention.state,
        laterUntil: headAttention.laterUntil,
        firstShownAt: headAttention.firstShownAt,
        lastShownAt: headAttention.lastShownAt,
        now: ctx.now,
        threadUpdatedAt: updatedAt,
      })
    ) {
      seenThreads.add(attention.providerThreadId);
      continue;
    }
    seenThreads.add(attention.providerThreadId);
    surfaced.push({
      event: head,
      attention: headAttention,
      threadMessageCount: eligibleThreadEvents.length,
    });
  }

  surfaced.sort((left, right) => {
    const byReceived = Date.parse(right.event.receivedAt) - Date.parse(left.event.receivedAt);
    return byReceived !== 0 ? byReceived : right.event.id.localeCompare(left.event.id);
  });

  const page = surfaced.slice(offset, offset + limit);
  await runtime.markEmailAttentionShownMany(ctx.db, {
    organizationId: ctx.owner.organizationId,
    communicationEventIds: page.map((item) => item.event.id),
    shownAt: ctx.now,
  });

  const nextOffset = offset + page.length;
  return {
    items: page.map((item) =>
      mapEmailIntelligenceReviewItem({
        event: item.event,
        category: item.attention.category,
        attentionLevel: item.attention.attentionLevel,
        state: item.attention.state,
        laterUntil: item.attention.laterUntil,
        inboxEligible: isGmailInboxEligible(item.event.labelIds),
        threadMessageCount: item.threadMessageCount,
      }),
    ),
    nextCursor: nextOffset < surfaced.length ? encodeOffsetCursor(nextOffset) : null,
  };
}

export async function recordOwnerEmailIntelligenceDecision(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    communicationEventId: string;
    decision: EmailAttentionState;
    laterUntil?: string | null;
  },
): Promise<EmailAttentionRecord> {
  if (input.decision !== 'keep' && input.decision !== 'later' && input.decision !== 'dismiss') {
    throw new GmailRequestError('validation', 'Decision must be keep, later, or dismiss.');
  }
  if (input.decision === 'later') {
    if (!input.laterUntil || !Number.isFinite(Date.parse(input.laterUntil))) {
      throw new GmailRequestError('validation', 'Later requires a valid laterUntil time.');
    }
  }
  const event = await loadAuthorizedEvent(ctx, input.communicationEventId);
  const runtime = await loadDbRuntime();
  const existing = await runtime.getEmailAttentionByEventId(
    ctx.db,
    ctx.owner.organizationId,
    event.id,
  );
  if (!existing) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }

  const decided = await ctx.db.$transaction(async (tx) => {
    const attention = await runtime.recordEmailAttentionDecision(tx, {
      organizationId: ctx.owner.organizationId,
      communicationEventId: event.id,
      state: input.decision,
      laterUntil: input.decision === 'later' ? input.laterUntil : null,
      decidedAt: ctx.now,
    });
    await runtime.createAuditEvent(tx, {
      id: `aei_dec_${randomBytes(12).toString('hex')}`.slice(0, 64),
      organizationId: ctx.owner.organizationId,
      actorKind: 'owner',
      ownerId: ctx.owner.ownerId,
      communicationAccountId: event.accountId ?? undefined,
      communicationEventId: event.id,
      action: `email_intelligence.attention_${input.decision}`,
      outcome: 'succeeded',
      note: buildEmailAttentionAuditNote({
        decision: input.decision as 'keep' | 'later' | 'dismiss',
        communicationEventId: event.id,
        providerThreadId: event.providerThreadId,
        category: attention.category,
        attentionLevel: attention.attentionLevel,
        previousState: existing.state,
        state: attention.state,
        laterUntil: attention.laterUntil,
      }),
      requestId: ctx.requestId,
      recordedAt: ctx.now,
    });
    return attention;
  });
  return decided;
}

export async function correctOwnerEmailIntelligenceClassification(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    communicationEventId: string;
    category: EmailAttentionCategory;
    attentionLevel: EmailAttentionLevel;
  },
): Promise<EmailAttentionRecord> {
  if (!isEmailAttentionCategory(input.category) || !isEmailAttentionLevel(input.attentionLevel)) {
    throw new GmailRequestError('validation', 'Category or attention level is invalid.');
  }
  const event = await loadAuthorizedEvent(ctx, input.communicationEventId);
  const runtime = await loadDbRuntime();
  const existing = await runtime.getEmailAttentionByEventId(
    ctx.db,
    ctx.owner.organizationId,
    event.id,
  );
  if (!existing) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  return ctx.db.$transaction(async (tx) => {
    const attention = await runtime.correctEmailAttentionClassification(tx, {
      organizationId: ctx.owner.organizationId,
      communicationEventId: event.id,
      category: input.category,
      attentionLevel: input.attentionLevel,
    });
    await runtime.createAuditEvent(tx, {
      id: `aei_cor_${randomBytes(12).toString('hex')}`.slice(0, 64),
      organizationId: ctx.owner.organizationId,
      actorKind: 'owner',
      ownerId: ctx.owner.ownerId,
      communicationAccountId: event.accountId ?? undefined,
      communicationEventId: event.id,
      action: 'email_intelligence.correction',
      outcome: 'succeeded',
      note: buildEmailIntelligenceCorrectionAuditNote({
        communicationEventId: event.id,
        providerThreadId: event.providerThreadId,
        previousCategory: existing.category,
        previousLevel: existing.attentionLevel,
        category: attention.category,
        attentionLevel: attention.attentionLevel,
      }),
      requestId: ctx.requestId,
      recordedAt: ctx.now,
    });
    return attention;
  });
}

export async function listOwnerEmailIntelligenceHistory(
  ctx: OwnerEmailIntelligenceContext,
  communicationEventId: string,
): Promise<{ threadId: string; messages: EmailIntelligenceHistoryMessageDto[] }> {
  const event = await loadAuthorizedEvent(ctx, communicationEventId);
  const runtime = await loadDbRuntime();
  const excluded = new Set(
    await runtime.listGmailExcludedSenderAddresses(ctx.db, ctx.owner.organizationId),
  );
  const threadEvents = (
    await runtime.listCommunicationEventsByProviderThreadId(
      ctx.db,
      ctx.owner.organizationId,
      event.providerThreadId,
    )
  ).filter((threadEvent) => eventIsReviewEligible(threadEvent, excluded));

  const excerpts = await runtime.listTemporaryCommunicationExcerptsByEventIds(
    ctx.db,
    ctx.owner.organizationId,
    threadEvents.map((threadEvent) => threadEvent.id),
  );
  const excerptByEvent = new Map(
    excerpts.map((excerpt) => [excerpt.communicationEventId, excerpt]),
  );

  return {
    threadId: event.providerThreadId,
    messages: threadEvents.map((threadEvent) => {
      const excerpt = excerptByEvent.get(threadEvent.id) ?? null;
      const available = isExcerptCurrentlyAvailable(excerpt, ctx.now);
      return {
        id: threadEvent.id,
        fromAddress: threadEvent.fromAddress,
        subject: threadEvent.subject,
        snippet: threadEvent.snippet,
        receivedAt: threadEvent.receivedAt,
        excerpt: available ? excerpt.content : null,
        excerptAvailable: available,
        hasAttachments: threadEvent.hasAttachments,
      };
    }),
  };
}

export async function loadOwnerGmailAccessToken(ctx: OwnerEmailIntelligenceContext): Promise<{
  accessToken: string;
  accountId: string;
}> {
  const runtime = await loadDbRuntime();
  const account = await runtime.getCommunicationAccountByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  if (!account || account.status !== 'connected') {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  const credential = await runtime.getGmailOAuthCredentialByAccountId(
    ctx.db,
    ctx.owner.organizationId,
    account.id,
  );
  if (!credential?.encryptedRefreshToken) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  const refreshToken = decryptToken(
    credential.encryptedRefreshToken,
    CIPHERTEXT_PURPOSE.GMAIL_REFRESH_TOKEN,
  );
  const accessToken = await getGmailAccessToken({ refreshToken });
  return { accessToken, accountId: account.id };
}

export async function listOwnerEmailIntelligenceAttachments(
  ctx: OwnerEmailIntelligenceContext,
  communicationEventId: string,
  deps?: {
    getAccessToken?: typeof getGmailAccessToken;
    getMessage?: typeof getMessage;
  },
): Promise<EmailIntelligenceAttachmentRef[]> {
  const event = await loadAuthorizedEvent(ctx, communicationEventId);
  const token = deps?.getAccessToken
    ? {
        accessToken: await deps.getAccessToken({ refreshToken: 'unused' }),
        accountId: event.accountId ?? '',
      }
    : await loadOwnerGmailAccessToken(ctx);
  if (event.accountId !== token.accountId && !deps?.getAccessToken) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  if (!event.hasAttachments && event.attachmentMetadata.length === 0) {
    return [];
  }
  const message = await (deps?.getMessage ?? getMessage)({
    accessToken: token.accessToken,
    messageId: event.providerMessageId,
  });
  if (message.id && message.id !== event.providerMessageId) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  return listGmailMessageAttachments(message);
}

export async function streamOwnerEmailIntelligenceAttachment(
  ctx: OwnerEmailIntelligenceContext,
  communicationEventId: string,
  attachmentId: string,
  deps?: {
    getAccessToken?: typeof getGmailAccessToken;
    getMessage?: typeof getMessage;
    getAttachment?: typeof getAttachment;
  },
): Promise<{ bytes: Buffer; filename: string; mimeType: string }> {
  if (!attachmentId || attachmentId.length > 512) {
    throw new GmailRequestError('validation', 'Attachment id is invalid.');
  }
  const listed = await listOwnerEmailIntelligenceAttachments(ctx, communicationEventId, deps);
  const match = listed.find((item) => item.attachmentId === attachmentId);
  if (!match) {
    throw new GmailRequestError('not_found', 'This Gmail attachment was not found.');
  }
  if (match.sizeBytes != null && match.sizeBytes > EI_ATTACHMENT_MAX_BYTES) {
    throw new GmailRequestError('validation', 'This attachment is too large to view.');
  }
  const event = await loadAuthorizedEvent(ctx, communicationEventId);
  const token = deps?.getAccessToken
    ? { accessToken: await deps.getAccessToken({ refreshToken: 'unused' }) }
    : await loadOwnerGmailAccessToken(ctx);
  const fetched = await (deps?.getAttachment ?? getAttachment)({
    accessToken: token.accessToken,
    messageId: event.providerMessageId,
    attachmentId,
  });
  const bytes = decodeGmailAttachmentBytes(fetched.data);
  if (bytes.length > EI_ATTACHMENT_MAX_BYTES) {
    throw new GmailRequestError('validation', 'This attachment is too large to view.');
  }
  return { bytes, filename: match.filename, mimeType: match.mimeType };
}

function encodeOffsetCursor(offset: number): string {
  return Buffer.from(String(offset), 'utf8').toString('base64url');
}

function decodeOffsetCursor(raw: string | null | undefined): number {
  if (!raw) {
    return 0;
  }
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    if (!/^\d+$/.test(decoded)) {
      throw new Error('invalid');
    }
    return Number.parseInt(decoded, 10);
  } catch {
    throw new GmailRequestError('validation', 'Email Intelligence review cursor is invalid.');
  }
}
