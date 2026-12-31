import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import {
  conversationEmailEditMetrics,
  decodeConversationEmailDraft,
  encodeConversationEmailDraft,
  parseConversationEmailDraft,
  type ConversationEmailDraft,
} from '@aicaa/rocket-core';
import { loadCoreIndex } from '@/lib/core/core-db';
import { requestTextRetained } from '@/lib/core/ask';
import { fingerprintOf } from '@/lib/core/g1/knowledge';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { GmailRequestError } from './errors';
import { getMessage, getPrimaryGmailSignature } from './gmail-api-client';
import { isEmailIntelligenceSendEnabled } from './email-intelligence-config';
import { requireSendCapability, submissionAmbiguous } from './email-intelligence-compose-service';
import {
  loadOwnerGmailAccessToken,
  type OwnerEmailIntelligenceContext,
} from './email-intelligence-review-service';
import { stripHtmlToPlain } from './normalize';
import { buildGmailReply } from './outbound/gmail-reply';
import { createGmailTransport } from './transport/gmail-transport';
import { assertValidAddressSpec } from './transport/mime';

type Context = OwnerEmailIntelligenceContext;
const key = (requestId: string) => 'core-email:' + requestId;

export async function loadConversationEmailDraftRecord(ctx: Context, requestId: string) {
  const { organizationId, ownerId } = ctx.owner;
  const request = await ctx.db.coreRequest.findFirst({
    where: {
      id: requestId,
      organizationId,
      actorId: ownerId,
      workflowId: 'step6.readonly',
      status: 'completed',
    },
  });
  if (!request || !(await requestTextRetained(ctx.db, organizationId, request))) {
    throw new GmailRequestError('not_found', 'Email draft was not found.');
  }
  const rows = await ctx.db.coreAuditEvent.findMany({
    where: { organizationId, requestId, action: 'step6_answer' },
    orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
    select: { note: true, actorKind: true },
  });
  const original = decodeConversationEmailDraft(
    rows.find((row) => row.actorKind === 'system')?.note ?? null,
  );
  if (!original) throw new GmailRequestError('not_found', 'Email draft was not found.');
  const final = decodeConversationEmailDraft(
    rows.filter((row) => row.actorKind === 'owner').at(-1)?.note ?? null,
  );
  const db = await loadDbRuntime();
  const ledger = await db.getEmailIntelligenceSendByIdempotencyKey(
    ctx.db,
    organizationId,
    key(requestId),
  );
  if (ledger && (ledger.kind !== 'conversation' || ledger.conversationRequestId !== requestId)) {
    throw new GmailRequestError('conflict', 'Draft delivery record does not match this request.');
  }
  const account = await db.getCommunicationAccountByOrganization(ctx.db, organizationId);
  return { original, final, ledger, account, db };
}

/** Prepare the same review baseline for the card and for edit comparison. */
async function prepareDraft(
  ctx: Context,
  original: ConversationEmailDraft,
  accountId: string,
  from: string,
) {
  const { accessToken, accountId: tokenAccountId } = await loadOwnerGmailAccessToken(ctx);
  if (tokenAccountId !== accountId)
    throw new GmailRequestError('conflict', 'The Gmail account changed.');
  const draft = { ...original };
  let reply: Extract<ReturnType<typeof buildGmailReply>, { ok: true }> | null = null;
  if (draft.replyToMessageId) {
    const source = await getMessage({ accessToken, messageId: draft.replyToMessageId });
    const built = buildGmailReply({
      from: { email: from },
      to: { email: draft.to[0] ?? from },
      textBody: draft.body,
      source,
    });
    if (!built.ok) throw new GmailRequestError('validation', 'Reply source unavailable.');
    reply = built;
    draft.subject = reply.message.subject;
  }
  const signature = stripHtmlToPlain(await getPrimaryGmailSignature(accessToken, from));
  if (signature && !draft.body.endsWith(signature)) draft.body += '\n\n' + signature;
  if (!encodeConversationEmailDraft(draft))
    throw new GmailRequestError('validation', 'Draft including its signature is too long.');
  return { draft, reply, signature, accessToken };
}

export async function persistConversationEmailDraftEnvelope(
  ctx: Context,
  requestId: string,
  draft: ConversationEmailDraft,
) {
  const encoded = encodeConversationEmailDraft(draft);
  if (!encoded) throw new GmailRequestError('validation', 'Draft is too long to store.');
  const core = await loadCoreIndex();
  await core.createCoreAuditEvent(ctx.db, {
    organizationId: ctx.owner.organizationId,
    ownerId: ctx.owner.ownerId,
    actorKind: 'owner',
    requestId,
    executionId: null,
    correlationId: null,
    action: 'step6_answer',
    outcome: 'recorded',
    note: encoded,
  });
}

async function withGmailDraftCardState<T extends Record<string, unknown>>(
  ctx: Context,
  draft: ConversationEmailDraft,
  base: T,
) {
  const { conversationGmailDraftCardExtras } = await import('./conversation-gmail-draft-save');
  return { ...base, ...(await conversationGmailDraftCardExtras(ctx, draft)) };
}

export async function readConversationEmailDraft(ctx: Context, requestId: string) {
  const { original, final, ledger, account } = await loadConversationEmailDraftRecord(
    ctx,
    requestId,
  );
  const from =
    ledger && ledger.communicationAccountId !== account?.id
      ? '(previous Gmail account)'
      : (account?.emailAddress ?? '');
  if (ledger) {
    const proposal = await ctx.db.coreKnowledgeEntry.findFirst({
      where: {
        organizationId: ctx.owner.organizationId,
        ownerId: ctx.owner.ownerId,
        sourceRequestId: requestId,
        status: 'proposed',
        collection: 'administration',
      },
      select: { id: true, body: true },
    });
    const draft = final ?? original;
    return withGmailDraftCardState(ctx, draft, {
      draft,
      from,
      status: ledger.status,
      updatedAt: ledger.updatedAt,
      sendEnabled: false,
      signatureAvailable: true,
      learningProposal: proposal ?? null,
    });
  }
  let draft = final ?? original;
  let signatureAvailable = false;
  let sendEnabled = false;
  if (account?.status === 'connected') {
    try {
      const prepared = (await prepareDraft(ctx, draft, account.id, from)).draft;
      draft = {
        ...prepared,
        gmailDraftId: draft.gmailDraftId,
        gmailMessageId: draft.gmailMessageId,
        gmailThreadId: draft.gmailThreadId,
        gmailDraftMissing: draft.gmailDraftMissing,
        attachments: draft.attachments,
        manifest: draft.manifest,
      };
      signatureAvailable = true;
      if (isEmailIntelligenceSendEnabled()) {
        sendEnabled = (await requireSendCapability(ctx)).accountId === account.id;
      }
    } catch {
      // Drafting and review work even when Gmail access or send scope is unavailable.
    }
  }
  return withGmailDraftCardState(ctx, draft, {
    draft,
    from,
    status: 'draft' as const,
    updatedAt: null,
    sendEnabled,
    signatureAvailable,
    learningProposal: null,
  });
}

/** Called only from the authenticated owner route. The model has no send tool. */
export async function decideConversationEmailDraft(
  ctx: Context,
  requestId: string,
  input: { action: 'send' | 'discard'; from: string; draft: unknown },
) {
  const { original, ledger, account, db } = await loadConversationEmailDraftRecord(ctx, requestId);
  if (ledger) return readConversationEmailDraft(ctx, requestId);
  const parsed = parseConversationEmailDraft(input.draft);
  const valid = parsed && parsed.replyToMessageId === original.replyToMessageId ? parsed : null;
  if (!valid && input.action === 'send') {
    throw new GmailRequestError('validation', 'Invalid or mismatched email draft.');
  }
  // Discard is a local decision, even if incomplete edits would fail send validation.
  const draft = valid ?? original;
  if (!account || account.emailAddress !== input.from) {
    throw new GmailRequestError(
      'conflict',
      'The connected email account changed. Reopen the draft.',
    );
  }
  let sendCommand: Parameters<ReturnType<typeof createGmailTransport>['send']>[0] | null = null;
  let prepared = original;
  let signature = '';
  if (input.action === 'send') {
    if (!isEmailIntelligenceSendEnabled())
      throw new GmailRequestError('conflict', 'Email sending is turned off.');
    if (!draft.to.length || !draft.subject.trim()) {
      throw new GmailRequestError('validation', 'A recipient and subject are required.');
    }
    // Validate edited recipients before a network call or the one-shot ledger claim.
    const addresses = (values: string[]) =>
      values.map((email) => {
        try {
          return { email: assertValidAddressSpec(email, 'recipient') };
        } catch {
          throw new GmailRequestError('validation', 'Correct the recipient email addresses.');
        }
      });
    const to = addresses(draft.to);
    const recipients = {
      additionalTo: to.slice(1),
      cc: addresses(draft.cc),
      bcc: addresses(draft.bcc),
    };
    const ready = await requireSendCapability(ctx);
    if (ready.accountId !== account.id)
      throw new GmailRequestError('conflict', 'The Gmail account changed.');
    const hydrated = await prepareDraft(ctx, original, account.id, account.emailAddress);
    prepared = hydrated.draft;
    signature = hydrated.signature;
    if (hydrated.reply && prepared.subject !== draft.subject) {
      throw new GmailRequestError(
        'validation',
        'Use the original reply subject to preserve the Gmail thread.',
      );
    }
    sendCommand = {
      accessToken: hydrated.accessToken,
      requestId: ctx.requestId,
      ...(hydrated.reply ? { threadId: hydrated.reply.threadId } : {}),
      message: {
        ...(hydrated.reply ? hydrated.reply.message : { deliveryPath: 'gmail_compose' as const }),
        from: { email: account.emailAddress },
        to: to[0]!,
        subject: draft.subject,
        textBody: draft.body,
        ...recipients,
      },
    };
  }

  const core = await loadCoreIndex();
  // Fixed one-attempt key per conversation draft, shared across devices.
  const claim = await db.claimEmailIntelligenceSend(ctx.db, {
    id: 'eis_' + randomBytes(12).toString('hex'),
    organizationId: ctx.owner.organizationId,
    conversationRequestId: requestId,
    communicationAccountId: account.id,
    kind: 'conversation',
    idempotencyKey: key(requestId),
    requestFingerprint: createHash('sha256')
      .update(JSON.stringify({ action: input.action, draft, from: input.from }))
      .digest('hex'),
    createdAt: ctx.now,
  });
  if (claim.outcome !== 'created') return readConversationEmailDraft(ctx, requestId);
  const event = {
    organizationId: ctx.owner.organizationId,
    ownerId: ctx.owner.ownerId,
    actorKind: 'owner' as const,
    requestId,
    executionId: null,
    correlationId: null,
  };
  let submitted = false;
  try {
    // Store the final exact owner-edited content only in the existing retained answer path.
    // The original system answer remains available for comparison; 90-day purge covers both.
    await core.createCoreAuditEvent(ctx.db, {
      ...event,
      action: 'step6_answer',
      outcome: 'recorded',
      note: encodeConversationEmailDraft(draft)!,
    });
    const metrics = conversationEmailEditMetrics(prepared, draft);
    const signatureComparable =
      input.action === 'send' && (!signature || draft.body.endsWith(signature));
    await core.createCoreAuditEvent(ctx.db, {
      ...event,
      action: 'conversation_email_edit',
      outcome: 'recorded',
      note: JSON.stringify({
        action: input.action,
        signatureComparable,
        validEdits: Boolean(valid),
        ...metrics,
      }),
    });
    if (input.action === 'discard') {
      await db.settleEmailIntelligenceSend(ctx.db, {
        organizationId: ctx.owner.organizationId,
        id: claim.send.id,
        status: 'discarded',
        updatedAt: new Date().toISOString(),
      });
    } else {
      submitted = true;
      const result = await createGmailTransport().send(sendCommand!);
      await db.settleEmailIntelligenceSend(ctx.db, {
        organizationId: ctx.owner.organizationId,
        id: claim.send.id,
        status: result.ok
          ? 'accepted'
          : submissionAmbiguous(result.failure)
            ? 'ambiguous'
            : 'failed',
        ...(result.ok
          ? {
              providerMessageId: result.acceptance.providerMessageId,
              providerThreadId: result.acceptance.providerThreadId ?? null,
            }
          : { failureCode: result.failure.code }),
        updatedAt: new Date().toISOString(),
      });
      // Learning failure must never alter successful delivery or provoke a retry.
      if (result.ok && signatureComparable) {
        try {
          await proposeEmailStyle(ctx, requestId, prepared, draft, signature);
        } catch {
          // The retained original/final and metrics remain available for later review.
        }
      }
    }
  } catch (error) {
    // After submission the state stays pending if settlement is unavailable; never resend.
    if (!submitted) {
      await db.settleEmailIntelligenceSend(ctx.db, {
        organizationId: ctx.owner.organizationId,
        id: claim.send.id,
        status: 'failed',
        failureCode: 'pre_send',
        updatedAt: new Date().toISOString(),
      });
    }
    throw error;
  }
  return readConversationEmailDraft(ctx, requestId);
}

/** Only generic style is proposed. No customer text, addresses, or factual edits enter memory. */
async function proposeEmailStyle(
  ctx: Context,
  requestId: string,
  original: ConversationEmailDraft,
  final: ConversationEmailDraft,
  signature: string,
) {
  if (process.env.CORE_G1_LEARNING !== 'true') return;
  const withoutSignature = (body: string) =>
    signature && body.endsWith(signature) ? body.slice(0, -signature.length).trim() : body.trim();
  const before = withoutSignature(original.body).length;
  const after = withoutSignature(final.body).length;
  if (before < 160 || after < 40 || after > before * 0.7) return;
  const body =
    'Prefer concise professional email drafts; preserve all essential transaction details.';
  const collection = 'administration' as const;
  const fingerprint = fingerprintOf(collection, body);
  const core = await loadCoreIndex();
  const prior = await core.listKnowledgeForOwner(
    ctx.db,
    ctx.owner.organizationId,
    ctx.owner.ownerId,
  );
  if (prior.some((entry) => entry.fingerprint === fingerprint)) return;
  await core.createKnowledgeEntry(ctx.db, {
    organizationId: ctx.owner.organizationId,
    ownerId: ctx.owner.ownerId,
    collection,
    userScope: 'professional',
    kind: 'proposal',
    status: 'proposed',
    authorization: 'unconfirmed',
    body,
    keywords: 'email draft concise',
    topic: 'administration:general',
    fingerprint,
    sourceRequestId: requestId,
    revision: 1,
  });
}
