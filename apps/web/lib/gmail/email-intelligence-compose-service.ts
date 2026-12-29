import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import {
  MAX_EMAIL_INTELLIGENCE_DRAFT_LENGTH,
  MAX_EMAIL_INTELLIGENCE_FORWARD_INTRO_LENGTH,
  MAX_EMAIL_INTELLIGENCE_INSTRUCTION_LENGTH,
  buildEmailIntelligenceDraftEditAuditNote,
  buildEmailIntelligenceDraftGenerationAuditNote,
  buildEmailIntelligenceInstructionAuditNote,
  buildEmailIntelligenceSendAuditNote,
  looksLikeInvoiceEmail,
  sanitizeEmailIntelligenceOwnerText,
  type EmailIntelligenceSendKind,
  type EmailIntelligenceSendStatus,
} from '@aicaa/domain';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { GmailRequestError } from './errors';
import {
  loadAuthorizedEvent,
  loadOwnerGmailAccessToken,
  type OwnerEmailIntelligenceContext,
} from './email-intelligence-review-service';
import {
  isEmailIntelligenceSendEnabled,
  resolveEmailIntelligenceAccountingRecipient,
} from './email-intelligence-config';
import { getAttachment, getMessage } from './gmail-api-client';
import { getGmailAccessToken } from './access-token';
import { createGmailTransport, type GmailRawSender } from './transport/gmail-transport';
import { evaluateGmailSendCapabilityFromStored } from './transport/send-capability';
import { buildGmailReply } from './outbound/gmail-reply';
import { buildOwnerGmailForward } from './outbound/gmail-forward';
import { assertValidAddressSpec } from './transport/mime';
import {
  draftOwnerEmailIntelligenceReply,
  type EmailIntelligenceDraftDeps,
} from './email-intelligence-reply-draft';

export interface EmailIntelligenceComposeDeps {
  getAccessToken?: typeof getGmailAccessToken;
  getMessage?: typeof getMessage;
  getAttachment?: typeof getAttachment;
  sendRaw?: GmailRawSender;
  draft?: EmailIntelligenceDraftDeps;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function sendId(): string {
  return `eis_${randomBytes(12).toString('hex')}`.slice(0, 64);
}

async function loadLiveExcerpt(
  ctx: OwnerEmailIntelligenceContext,
  communicationEventId: string,
): Promise<string | null> {
  const runtime = await loadDbRuntime();
  const excerpt = await runtime.getTemporaryCommunicationExcerptByEventId(
    ctx.db,
    ctx.owner.organizationId,
    communicationEventId,
  );
  if (!excerpt || excerpt.purgedAt != null || excerpt.content.trim().length === 0) {
    return null;
  }
  if (Date.parse(excerpt.purgeAt) <= Date.parse(ctx.now)) {
    return null;
  }
  return excerpt.content;
}

function headerAddress(
  source: { payload?: { headers?: Array<{ name?: string; value?: string }> } },
  name: string,
): string | null {
  const target = name.toLowerCase();
  for (const header of source.payload?.headers ?? []) {
    if ((header.name ?? '').toLowerCase() !== target || !header.value) {
      continue;
    }
    const match = header.value.match(/<([^>]+)>/);
    const raw = (match?.[1] ?? header.value).trim().toLowerCase();
    return raw.includes('@') ? raw : null;
  }
  return null;
}

async function latestInboundEvent(
  ctx: OwnerEmailIntelligenceContext,
  event: Awaited<ReturnType<typeof loadAuthorizedEvent>>,
): Promise<Awaited<ReturnType<typeof loadAuthorizedEvent>>> {
  const runtime = await loadDbRuntime();
  const account = await runtime.getCommunicationAccountByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  const ownerEmail = account?.emailAddress.trim().toLowerCase() ?? '';
  const threadEvents = await runtime.listCommunicationEventsByProviderThreadId(
    ctx.db,
    ctx.owner.organizationId,
    event.providerThreadId,
  );
  for (let index = threadEvents.length - 1; index >= 0; index -= 1) {
    const candidate = threadEvents[index]!;
    if (candidate.fromAddress.trim().toLowerCase() !== ownerEmail) {
      return candidate;
    }
  }
  if (event.fromAddress.trim().toLowerCase() !== ownerEmail) {
    return event;
  }
  throw new GmailRequestError('validation', 'No inbound reply recipient is available.');
}

async function ownerEmailAddress(ctx: OwnerEmailIntelligenceContext): Promise<string> {
  const runtime = await loadDbRuntime();
  const account = await runtime.getCommunicationAccountByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  return account?.emailAddress.trim().toLowerCase() ?? '';
}

async function resolveReplyRecipient(
  ctx: OwnerEmailIntelligenceContext,
  event: Awaited<ReturnType<typeof loadAuthorizedEvent>>,
  replyTo?: string | null,
): Promise<string> {
  const ownerEmail = await ownerEmailAddress(ctx);
  if (replyTo && replyTo !== ownerEmail) {
    return replyTo;
  }
  const inbound = await latestInboundEvent(ctx, event);
  return inbound.fromAddress.trim().toLowerCase();
}

async function resolvePreparedReplyRecipient(
  ctx: OwnerEmailIntelligenceContext,
  event: Awaited<ReturnType<typeof loadAuthorizedEvent>>,
  deps?: EmailIntelligenceComposeDeps,
): Promise<string> {
  const inbound = await latestInboundEvent(ctx, event);
  const accessToken = await resolveAccessToken(ctx, deps);
  const source = await (deps?.getMessage ?? getMessage)({
    accessToken,
    messageId: inbound.providerMessageId,
  });
  return resolveReplyRecipient(ctx, event, headerAddress(source, 'Reply-To'));
}

async function approvedReplyRecipient(
  ctx: OwnerEmailIntelligenceContext,
  event: Awaited<ReturnType<typeof loadAuthorizedEvent>>,
  input: { toAddress: string; preparedToAddress: string },
  replyTo?: string | null,
): Promise<string> {
  let approved: string;
  let prepared: string;
  try {
    approved = assertValidAddressSpec(input.toAddress, 'recipient').toLowerCase();
    prepared = assertValidAddressSpec(input.preparedToAddress, 'recipient').toLowerCase();
  } catch {
    throw new GmailRequestError('validation', 'Reply recipient is invalid.');
  }
  const ownerEmail = await ownerEmailAddress(ctx);
  if (approved === ownerEmail || prepared === ownerEmail) {
    throw new GmailRequestError('validation', 'A reply cannot be addressed to the Owner.');
  }
  const current = (await resolveReplyRecipient(ctx, event, replyTo)).trim().toLowerCase();
  if (approved === prepared && current !== prepared) {
    throw new GmailRequestError(
      'conflict',
      'The reply recipient changed. Review the recipient again before sending.',
    );
  }
  return approved;
}

export async function requireSendCapability(ctx: OwnerEmailIntelligenceContext): Promise<{
  accessToken: string;
  accountId: string;
  fromEmail: string;
}> {
  const runtime = await loadDbRuntime();
  const account = await runtime.getCommunicationAccountByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  if (!account || account.status !== 'connected') {
    throw new GmailRequestError('conflict', 'Gmail is not connected.');
  }
  const credential = await runtime.getGmailOAuthCredentialByAccountId(
    ctx.db,
    ctx.owner.organizationId,
    account.id,
  );
  const capability = evaluateGmailSendCapabilityFromStored({
    connected: true,
    grantedScopes: credential?.grantedScopes,
  });
  if (capability.state !== 'send_available') {
    throw new GmailRequestError('conflict', 'Gmail send permission is required.');
  }
  return {
    accessToken: '',
    accountId: account.id,
    fromEmail: account.emailAddress,
  };
}

const UNRESOLVED_SEND_MESSAGE =
  'This send is awaiting reconciliation and will not be retried automatically.';

type EventSendKind = Exclude<EmailIntelligenceSendKind, 'conversation'>;

async function rejectIfUnresolvedSend(
  ctx: OwnerEmailIntelligenceContext,
  communicationEventId: string,
  kind: EventSendKind,
): Promise<void> {
  const runtime = await loadDbRuntime();
  const unresolved = await runtime.findUnresolvedEmailIntelligenceSend(ctx.db, {
    organizationId: ctx.owner.organizationId,
    communicationEventId,
    kind,
  });
  if (unresolved) {
    throw new GmailRequestError('conflict', UNRESOLVED_SEND_MESSAGE);
  }
}

export function submissionAmbiguous(failure: {
  code: string;
  ambiguous: boolean;
  httpStatus?: number;
}): boolean {
  // Used only after Email Intelligence has called the Gmail send transport. A failure is definite
  // only when non-delivery is established. The shared taxonomy is left unchanged for other callers.
  if (failure.ambiguous || failure.code === 'GMAIL_NETWORK_ERROR') {
    return true;
  }
  const status = failure.httpStatus;
  if (status == null) {
    // No HTTP response. MIME and configuration failures happen before sendRaw, so nothing was sent.
    return false;
  }
  // 408 is the one 4xx that does not prove Gmail rejected the body. Every other 4xx is a refusal.
  if (status >= 400 && status <= 499) {
    return status === 408;
  }
  // 1xx, 3xx, 5xx, and any other status are not a completed rejection.
  return true;
}

async function resolveAccessToken(
  ctx: OwnerEmailIntelligenceContext,
  deps?: EmailIntelligenceComposeDeps,
): Promise<string> {
  if (deps?.getAccessToken) {
    return deps.getAccessToken({ refreshToken: 'unused' });
  }
  const token = await loadOwnerGmailAccessToken(ctx);
  return token.accessToken;
}

export async function prepareOwnerEmailIntelligenceReply(
  ctx: OwnerEmailIntelligenceContext,
  input: { communicationEventId: string; instruction?: string | null },
  deps?: EmailIntelligenceComposeDeps,
): Promise<{
  communicationEventId: string;
  toAddress: string;
  subject: string;
  suggestedBody: string;
  suggestedHash: string;
  suggestionSource: 'ai' | 'fallback';
  fallbackReason: string | null;
  invoiceLikely: boolean;
  accountingRecipient: string | null;
}> {
  const event = await loadAuthorizedEvent(ctx, input.communicationEventId);
  const runtime = await loadDbRuntime();
  const attention = await runtime.getEmailAttentionByEventId(
    ctx.db,
    ctx.owner.organizationId,
    event.id,
  );
  if (!attention) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  const instruction = input.instruction
    ? sanitizeEmailIntelligenceOwnerText(
        input.instruction,
        MAX_EMAIL_INTELLIGENCE_INSTRUCTION_LENGTH,
      )
    : '';
  if (instruction) {
    await runtime.createAuditEvent(ctx.db, {
      id: `aei_ins_${randomBytes(12).toString('hex')}`.slice(0, 64),
      organizationId: ctx.owner.organizationId,
      actorKind: 'owner',
      ownerId: ctx.owner.ownerId,
      communicationAccountId: event.accountId ?? undefined,
      communicationEventId: event.id,
      action: 'email_intelligence.instruction',
      outcome: 'succeeded',
      note: buildEmailIntelligenceInstructionAuditNote({
        communicationEventId: event.id,
        instructionLength: instruction.length,
        instructionHash: sha256Hex(instruction),
      }),
      requestId: ctx.requestId,
      recordedAt: ctx.now,
    });
  }
  const excerpt = await loadLiveExcerpt(ctx, event.id);
  const threadEvents = await runtime.listCommunicationEventsByProviderThreadId(
    ctx.db,
    ctx.owner.organizationId,
    event.providerThreadId,
  );
  const priorEvents = threadEvents.filter((threadEvent) => threadEvent.id !== event.id);
  const priorExcerpts = await runtime.listTemporaryCommunicationExcerptsByEventIds(
    ctx.db,
    ctx.owner.organizationId,
    priorEvents.map((threadEvent) => threadEvent.id),
  );
  const excerptByEvent = new Map(priorExcerpts.map((row) => [row.communicationEventId, row]));
  const threadHistory = priorEvents.map((threadEvent) => {
    const prior = excerptByEvent.get(threadEvent.id) ?? null;
    const available =
      prior != null &&
      prior.purgedAt == null &&
      prior.content.trim().length > 0 &&
      Date.parse(prior.purgeAt) > Date.parse(ctx.now);
    return {
      fromAddress: threadEvent.fromAddress,
      subject: threadEvent.subject,
      excerpt: available ? prior.content : threadEvent.snippet,
      receivedAt: threadEvent.receivedAt,
    };
  });
  const drafted = await draftOwnerEmailIntelligenceReply({
    db: ctx.db,
    now: ctx.now,
    context: {
      organizationId: ctx.owner.organizationId,
      eventId: event.id,
      fromAddress: event.fromAddress,
      subject: event.subject,
      snippet: event.snippet,
      excerpt,
      category: attention.category,
      attentionLevel: attention.attentionLevel,
      instruction: instruction || null,
      threadHistory,
    },
    deps: deps?.draft,
  });
  const suggestedBody = drafted.suggestedBody;
  const suggestedHash = sha256Hex(suggestedBody);
  await runtime.createAuditEvent(ctx.db, {
    id: `aei_gen_${randomBytes(12).toString('hex')}`.slice(0, 64),
    organizationId: ctx.owner.organizationId,
    actorKind: 'owner',
    ownerId: ctx.owner.ownerId,
    communicationAccountId: event.accountId ?? undefined,
    communicationEventId: event.id,
    action: 'email_intelligence.draft_generate',
    outcome: 'succeeded',
    note: buildEmailIntelligenceDraftGenerationAuditNote({
      communicationEventId: event.id,
      source: drafted.source,
      fallbackReason: drafted.fallbackReason,
      historyUsed: drafted.historyUsed,
      knowledgeUsed: drafted.knowledgeUsed,
      draftLength: suggestedBody.length,
      draftHash: suggestedHash,
    }),
    requestId: ctx.requestId,
    recordedAt: ctx.now,
  });
  return {
    communicationEventId: event.id,
    toAddress: await resolvePreparedReplyRecipient(ctx, event, deps),
    subject: event.subject ? `Re: ${event.subject.replace(/^(Re:\s*)+/i, '')}` : 'Re: (no subject)',
    suggestedBody,
    suggestedHash,
    suggestionSource: drafted.source,
    fallbackReason: drafted.fallbackReason,
    invoiceLikely: looksLikeInvoiceEmail({
      subject: event.subject,
      snippet: event.snippet,
      excerpt,
    }),
    accountingRecipient: resolveEmailIntelligenceAccountingRecipient(),
  };
}

export async function prepareOwnerEmailIntelligenceForward(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    communicationEventId: string;
    kind?: 'forward' | 'invoice_forward';
    recipientEmail?: string | null;
    ownerIntro?: string | null;
  },
): Promise<{
  communicationEventId: string;
  kind: 'forward' | 'invoice_forward';
  recipientEmail: string | null;
  accountingRecipient: string | null;
  invoiceLikely: boolean;
  subject: string;
  ownerIntro: string;
  previewText: string;
}> {
  const event = await loadAuthorizedEvent(ctx, input.communicationEventId);
  const excerpt = await loadLiveExcerpt(ctx, event.id);
  const invoiceLikely = looksLikeInvoiceEmail({
    subject: event.subject,
    snippet: event.snippet,
    excerpt,
  });
  const kind = input.kind === 'invoice_forward' ? 'invoice_forward' : 'forward';
  const accountingRecipient = resolveEmailIntelligenceAccountingRecipient();
  let recipientEmail: string | null = null;
  if (input.recipientEmail) {
    recipientEmail = assertValidAddressSpec(input.recipientEmail, 'recipient');
  } else if (kind === 'invoice_forward' && accountingRecipient) {
    recipientEmail = accountingRecipient;
  }
  const ownerIntro = sanitizeEmailIntelligenceOwnerText(
    input.ownerIntro ?? (kind === 'invoice_forward' ? 'Please find the invoice attached.' : ''),
    MAX_EMAIL_INTELLIGENCE_FORWARD_INTRO_LENGTH,
  );
  const previewText = [
    ownerIntro,
    '',
    '---------- Forwarded message ----------',
    `From: ${event.fromAddress}`,
    event.subject ? `Subject: ${event.subject}` : null,
    '',
    excerpt ?? event.snippet ?? '',
  ]
    .filter((line) => line != null)
    .join('\n');
  return {
    communicationEventId: event.id,
    kind,
    recipientEmail,
    accountingRecipient,
    invoiceLikely,
    subject: event.subject ? `Fwd: ${event.subject.replace(/^(Fwd:\s*)+/i, '')}` : 'Fwd:',
    ownerIntro,
    previewText,
  };
}

async function recordDraftEditAudit(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    eventId: string;
    accountId: string | null;
    kind: EventSendKind;
    suggested: string;
    finalText: string;
  },
): Promise<void> {
  const runtime = await loadDbRuntime();
  const suggestedHash = sha256Hex(input.suggested);
  const finalHash = sha256Hex(input.finalText);
  await runtime.createAuditEvent(ctx.db, {
    id: `aei_dft_${randomBytes(12).toString('hex')}`.slice(0, 64),
    organizationId: ctx.owner.organizationId,
    actorKind: 'owner',
    ownerId: ctx.owner.ownerId,
    communicationAccountId: input.accountId ?? undefined,
    communicationEventId: input.eventId,
    action: 'email_intelligence.draft_edit',
    outcome: 'succeeded',
    note: buildEmailIntelligenceDraftEditAuditNote({
      communicationEventId: input.eventId,
      kind: input.kind,
      edited: suggestedHash !== finalHash,
      suggestedLength: input.suggested.length,
      finalLength: input.finalText.length,
      suggestedHash,
      finalHash,
    }),
    requestId: ctx.requestId,
    recordedAt: ctx.now,
  });
}

async function recordSendAudit(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    eventId: string;
    accountId: string | null;
    threadId: string;
    sendKind: EventSendKind;
    status: EmailIntelligenceSendStatus;
    sendId: string;
    failureCode?: string | null;
    outcome: 'succeeded' | 'failed';
  },
): Promise<void> {
  const runtime = await loadDbRuntime();
  await runtime.createAuditEvent(ctx.db, {
    id: `aei_snd_${input.sendId}`.slice(0, 64),
    organizationId: ctx.owner.organizationId,
    actorKind: 'owner',
    ownerId: ctx.owner.ownerId,
    communicationAccountId: input.accountId ?? undefined,
    communicationEventId: input.eventId,
    action:
      input.sendKind === 'reply'
        ? 'email_intelligence.reply_send'
        : input.sendKind === 'invoice_forward'
          ? 'email_intelligence.invoice_fwd'
          : 'email_intelligence.forward_send',
    outcome: input.outcome,
    note: buildEmailIntelligenceSendAuditNote({
      communicationEventId: input.eventId,
      providerThreadId: input.threadId,
      sendKind: input.sendKind,
      status: input.status,
      sendId: input.sendId,
      failureCode: input.failureCode,
    }),
    requestId: ctx.requestId,
    recordedAt: ctx.now,
  });
}

async function prepareReplySubmission(
  ctx: OwnerEmailIntelligenceContext,
  input: { communicationEventId: string; toAddress: string; preparedToAddress: string },
  deps?: EmailIntelligenceComposeDeps,
): Promise<{ recipient: string; source: Awaited<ReturnType<typeof getMessage>> }> {
  const event = await loadAuthorizedEvent(ctx, input.communicationEventId);
  await requireSendCapability(ctx);
  const inbound = await latestInboundEvent(ctx, event);
  const accessToken = await resolveAccessToken(ctx, deps);
  let source: Awaited<ReturnType<typeof getMessage>>;
  try {
    source = await (deps?.getMessage ?? getMessage)({
      accessToken,
      messageId: inbound.providerMessageId,
    });
  } catch (error) {
    if (error instanceof GmailRequestError) {
      throw error;
    }
    throw new GmailRequestError('validation', 'The source message could not be read.');
  }
  const recipient = await approvedReplyRecipient(
    ctx,
    event,
    { toAddress: input.toAddress, preparedToAddress: input.preparedToAddress },
    headerAddress(source, 'Reply-To'),
  );
  return { recipient, source };
}

export async function sendOwnerEmailIntelligenceReply(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    communicationEventId: string;
    body: string;
    suggestedBody?: string | null;
    toAddress: string;
    preparedToAddress: string;
    idempotencyKey: string;
  },
  deps?: EmailIntelligenceComposeDeps,
): Promise<{
  id: string;
  status: EmailIntelligenceSendStatus;
  providerMessageId: string | null;
  providerThreadId: string | null;
}> {
  if (!isEmailIntelligenceSendEnabled()) {
    throw new GmailRequestError('configuration_error', 'Email sending is turned off.');
  }
  const body = sanitizeEmailIntelligenceOwnerText(input.body, MAX_EMAIL_INTELLIGENCE_DRAFT_LENGTH);
  if (!body) {
    throw new GmailRequestError('validation', 'Reply body is required.');
  }
  await rejectIfUnresolvedSend(ctx, input.communicationEventId, 'reply');
  const prepared = await prepareReplySubmission(ctx, input, deps);
  return executeOwnerSend(
    ctx,
    {
      communicationEventId: input.communicationEventId,
      kind: 'reply',
      idempotencyKey: input.idempotencyKey,
      fingerprintSource: `reply:${prepared.recipient}:${body}`,
      suggested: input.suggestedBody ?? '',
      finalText: body,
    },
    deps,
    async ({ fromEmail, accessToken, markSubmitted }) => {
      const built = buildGmailReply({
        from: { email: fromEmail },
        to: { email: prepared.recipient },
        textBody: body,
        source: prepared.source,
      });
      if (!built.ok) {
        return { ok: false as const, failureCode: built.failure.code, ambiguous: false };
      }
      markSubmitted();
      const transport = createGmailTransport({ sendRaw: deps?.sendRaw });
      const sent = await transport.send({
        accessToken,
        message: built.message,
        threadId: built.threadId,
        requestId: ctx.requestId,
      });
      if (!sent.ok) {
        return {
          ok: false as const,
          failureCode: sent.failure.code,
          ambiguous: submissionAmbiguous(sent.failure),
        };
      }
      return {
        ok: true as const,
        providerMessageId: sent.acceptance.providerMessageId,
        providerThreadId: sent.acceptance.providerThreadId ?? built.threadId,
      };
    },
  );
}

export async function sendOwnerEmailIntelligenceForward(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    communicationEventId: string;
    kind: 'forward' | 'invoice_forward';
    recipientEmail: string;
    ownerIntro: string;
    suggestedIntro?: string | null;
    idempotencyKey: string;
  },
  deps?: EmailIntelligenceComposeDeps,
): Promise<{
  id: string;
  status: EmailIntelligenceSendStatus;
  providerMessageId: string | null;
  providerThreadId: string | null;
}> {
  if (!isEmailIntelligenceSendEnabled()) {
    throw new GmailRequestError('configuration_error', 'Email sending is turned off.');
  }
  await rejectIfUnresolvedSend(ctx, input.communicationEventId, input.kind);
  let recipientEmail: string;
  try {
    recipientEmail = assertValidAddressSpec(input.recipientEmail, 'recipient');
  } catch {
    throw new GmailRequestError('validation', 'Forward recipient is invalid.');
  }
  const ownerIntro = sanitizeEmailIntelligenceOwnerText(
    input.ownerIntro,
    MAX_EMAIL_INTELLIGENCE_FORWARD_INTRO_LENGTH,
  );
  return executeOwnerSend(
    ctx,
    {
      communicationEventId: input.communicationEventId,
      kind: input.kind,
      idempotencyKey: input.idempotencyKey,
      fingerprintSource: `${input.kind}:${recipientEmail}:${ownerIntro}`,
      suggested: input.suggestedIntro ?? '',
      finalText: ownerIntro,
    },
    deps,
    async ({ event, fromEmail, accessToken, accountId, markSubmitted }) => {
      const built = await buildOwnerGmailForward(
        {
          from: { email: fromEmail },
          to: { email: recipientEmail },
          ownerIntro,
          source: {
            providerMessageId: event.providerMessageId,
            organizationId: ctx.owner.organizationId,
            accountId,
          },
        },
        {
          accessToken,
          getMessage: deps?.getMessage ?? getMessage,
          getAttachment: deps?.getAttachment ?? getAttachment,
        },
      );
      if (!built.ok) {
        return { ok: false as const, failureCode: built.failure.code, ambiguous: false };
      }
      markSubmitted();
      const transport = createGmailTransport({ sendRaw: deps?.sendRaw });
      const sent = await transport.send({
        accessToken,
        message: built.message,
        requestId: ctx.requestId,
      });
      if (!sent.ok) {
        return {
          ok: false as const,
          failureCode: sent.failure.code,
          ambiguous: submissionAmbiguous(sent.failure),
        };
      }
      return {
        ok: true as const,
        providerMessageId: sent.acceptance.providerMessageId,
        providerThreadId: sent.acceptance.providerThreadId ?? null,
      };
    },
  );
}

async function executeOwnerSend(
  ctx: OwnerEmailIntelligenceContext,
  input: {
    communicationEventId: string;
    kind: EventSendKind;
    idempotencyKey: string;
    fingerprintSource: string;
    suggested: string;
    finalText: string;
  },
  deps: EmailIntelligenceComposeDeps | undefined,
  send: (ready: {
    event: Awaited<ReturnType<typeof loadAuthorizedEvent>>;
    fromEmail: string;
    accessToken: string;
    accountId: string;
    markSubmitted: () => void;
  }) => Promise<
    | { ok: true; providerMessageId: string; providerThreadId: string | null }
    | { ok: false; failureCode: string; ambiguous: boolean }
  >,
): Promise<{
  id: string;
  status: EmailIntelligenceSendStatus;
  providerMessageId: string | null;
  providerThreadId: string | null;
}> {
  const event = await loadAuthorizedEvent(ctx, input.communicationEventId);
  const ready = await requireSendCapability(ctx);
  if (event.accountId !== ready.accountId) {
    throw new GmailRequestError('not_found', 'This Gmail message was not found.');
  }
  const runtime = await loadDbRuntime();
  const fingerprint = sha256Hex(
    `${ctx.owner.organizationId}:${event.id}:${input.kind}:${input.fingerprintSource}`,
  );
  const claim = await runtime.claimEmailIntelligenceSend(ctx.db, {
    id: sendId(),
    organizationId: ctx.owner.organizationId,
    communicationEventId: event.id,
    communicationAccountId: ready.accountId,
    kind: input.kind,
    idempotencyKey: input.idempotencyKey,
    requestFingerprint: fingerprint,
    createdAt: ctx.now,
  });
  if (claim.outcome === 'unresolved') {
    throw new GmailRequestError('conflict', UNRESOLVED_SEND_MESSAGE);
  }
  if (claim.outcome === 'existing') {
    const existing = claim.send;
    if (existing.requestFingerprint !== fingerprint) {
      throw new GmailRequestError(
        'conflict',
        'Idempotency-Key was already used for a different request.',
      );
    }
    if (existing.status === 'pending' || existing.status === 'ambiguous') {
      throw new GmailRequestError('conflict', UNRESOLVED_SEND_MESSAGE);
    }
    if (existing.status === 'failed') {
      throw new GmailRequestError(
        'validation',
        'The previous send failed. Start a new send attempt to retry.',
      );
    }
    return {
      id: existing.id,
      status: existing.status,
      providerMessageId: existing.providerMessageId,
      providerThreadId: existing.providerThreadId,
    };
  }

  const created = claim.send;

  let submitted = false;
  let result: Awaited<ReturnType<typeof send>>;
  try {
    await recordDraftEditAudit(ctx, {
      eventId: event.id,
      accountId: event.accountId,
      kind: input.kind,
      suggested: input.suggested,
      finalText: input.finalText,
    });
    const accessToken = await resolveAccessToken(ctx, deps);
    result = await send({
      event,
      fromEmail: ready.fromEmail,
      accessToken,
      accountId: ready.accountId,
      markSubmitted: () => {
        submitted = true;
      },
    });
  } catch (error) {
    if (!submitted) {
      await runtime.settleEmailIntelligenceSend(ctx.db, {
        organizationId: ctx.owner.organizationId,
        id: created.id,
        status: 'failed',
        failureCode: 'pre_send',
        updatedAt: ctx.now,
      });
      await recordSendAudit(ctx, {
        eventId: event.id,
        accountId: event.accountId,
        threadId: event.providerThreadId,
        sendKind: input.kind,
        status: 'failed',
        sendId: created.id,
        failureCode: 'pre_send',
        outcome: 'failed',
      });
    }
    throw error;
  }

  if (result.ok) {
    const settled = await runtime.settleEmailIntelligenceSend(ctx.db, {
      organizationId: ctx.owner.organizationId,
      id: created.id,
      status: 'accepted',
      providerMessageId: result.providerMessageId,
      providerThreadId: result.providerThreadId,
      updatedAt: ctx.now,
    });
    await recordSendAudit(ctx, {
      eventId: event.id,
      accountId: event.accountId,
      threadId: event.providerThreadId,
      sendKind: input.kind,
      status: 'accepted',
      sendId: created.id,
      outcome: 'succeeded',
    });
    return {
      id: settled.id,
      status: settled.status,
      providerMessageId: settled.providerMessageId,
      providerThreadId: settled.providerThreadId,
    };
  }

  const status: EmailIntelligenceSendStatus = result.ambiguous ? 'ambiguous' : 'failed';
  await runtime.settleEmailIntelligenceSend(ctx.db, {
    organizationId: ctx.owner.organizationId,
    id: created.id,
    status,
    failureCode: result.failureCode,
    updatedAt: ctx.now,
  });
  await recordSendAudit(ctx, {
    eventId: event.id,
    accountId: event.accountId,
    threadId: event.providerThreadId,
    sendKind: input.kind,
    status,
    sendId: created.id,
    failureCode: result.failureCode,
    outcome: 'failed',
  });
  if (result.ambiguous) {
    throw new GmailRequestError(
      'conflict',
      'This send is awaiting reconciliation and will not be retried automatically.',
    );
  }
  throw new GmailRequestError('validation', 'The message could not be sent.');
}
