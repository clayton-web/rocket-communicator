import 'server-only';
import { createHash } from 'node:crypto';
import { isAttachmentsEnabled } from '@/lib/core/attachments/http';
import { ATTACHMENT_ID, detectContentType } from '@/lib/core/attachments/limits';
import { getAttachment as getCoreAttachment } from '@/lib/core/attachments/service';
import { getAttachmentStorage, storageKeyFor } from '@/lib/core/attachments/storage';
import {
  decodeConversationEmailDraft,
  parseConversationEmailDraft,
  type ConversationEmailAttachmentManifestItem,
  type ConversationEmailAttachmentRequest,
  type ConversationEmailDraft,
} from '@aicaa/rocket-core';
import { loadDbRuntime } from '@/lib/db/runtime-db';
import { GmailRequestError } from './errors';
import {
  createDraft,
  getAttachment,
  getDraft,
  getMessage,
  GmailDraftNotFoundError,
  updateDraft,
} from './gmail-api-client';
import { listGmailMessageAttachments } from './email-intelligence-attachments';
import { loadOwnerGmailAccessToken } from './email-intelligence-review-service';
import { buildGmailReply } from './outbound/gmail-reply';
import {
  GMAIL_FORWARD_MAX_ATTACHMENT_TOTAL_BYTES,
  GMAIL_FORWARD_MAX_ATTACHMENTS,
  GMAIL_FORWARD_MAX_SINGLE_ATTACHMENT_BYTES,
  GMAIL_SEND_SIMPLE_JSON_SAFE_BYTES,
} from './transport/limits';
import { buildMimeMessage, toBase64Url, assertValidAddressSpec } from './transport/mime';
import type { OutboundAttachment } from './transport/outbound-types';
import { parseGrantedScopes } from './transport/scopes';
import {
  loadConversationEmailDraftRecord,
  persistConversationEmailDraftEnvelope,
  readConversationEmailDraft,
} from './conversation-email-draft';
import type { OwnerEmailIntelligenceContext } from './email-intelligence-review-service';

type Context = OwnerEmailIntelligenceContext;

export const GMAIL_DRAFT_PERMISSION_NEEDED = 'Gmail draft permission needed';
export const GMAIL_DRAFT_SAVED = 'Saved to Gmail Drafts';
export const GMAIL_DRAFT_GONE =
  'The Gmail draft was deleted or sent outside Rocket. Save again only if you want a new draft.';

const PARAGON_REASON = 'Not attached (not retrievable yet)';

export function shouldUseGmailDraftUpload(rawMimeBytes: number): boolean {
  return rawMimeBytes > GMAIL_SEND_SIMPLE_JSON_SAFE_BYTES;
}

export function gmailDraftComposeUrl(messageId: string, accountEmail: string): string {
  return (
    'https://mail.google.com/mail/u/' +
    encodeURIComponent(accountEmail) +
    '/#drafts?compose=' +
    encodeURIComponent(messageId)
  );
}

function requestedManifest(
  requests: readonly ConversationEmailAttachmentRequest[],
): ConversationEmailAttachmentManifestItem[] {
  return requests.map((item) => ({
    key: item.key,
    filename: item.filename ?? item.source,
    sizeBytes: null,
    status: item.source === 'gmail' || item.source === 'core' ? 'requested' : 'not_retrievable',
    ...(item.source === 'gmail' || item.source === 'core' ? {} : { reason: PARAGON_REASON }),
  }));
}

function walkDraftParts(
  part:
    | {
        filename?: string;
        body?: { attachmentId?: string; size?: number };
        parts?: unknown[];
      }
    | undefined,
  into: Array<{ filename: string; sizeBytes: number; attachmentId?: string }>,
): void {
  if (!part) return;
  const filename = (part.filename ?? '').trim();
  if (filename) {
    into.push({
      filename,
      sizeBytes: typeof part.body?.size === 'number' ? part.body.size : 0,
      attachmentId: part.body?.attachmentId,
    });
  }
  for (const child of part.parts ?? []) {
    walkDraftParts(child as typeof part, into);
  }
}

export function reconcileDraftAttachments(input: {
  requested: Array<{ key: string; filename: string; sizeBytes: number }>;
  savedParts: Array<{ filename: string; sizeBytes: number; attachmentId?: string }>;
}): ConversationEmailAttachmentManifestItem[] {
  const unused = [...input.savedParts];
  return input.requested.map((item) => {
    const index = unused.findIndex(
      (part) => part.filename === item.filename && part.sizeBytes === item.sizeBytes,
    );
    if (index < 0) {
      return {
        key: item.key,
        filename: item.filename,
        sizeBytes: item.sizeBytes,
        status: 'missing' as const,
        reason: 'Gmail draft did not contain this filename and size.',
      };
    }
    const [matched] = unused.splice(index, 1);
    return {
      key: item.key,
      filename: item.filename,
      sizeBytes: item.sizeBytes,
      status: 'attached' as const,
      ...(matched?.attachmentId ? { draftAttachmentId: matched.attachmentId } : {}),
    };
  });
}

async function requireComposeCapability(ctx: Context): Promise<{
  accessToken: string;
  accountId: string;
  fromEmail: string;
} | null> {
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
  if (!parseGrantedScopes(credential?.grantedScopes).canCompose) {
    return null;
  }
  const token = await loadOwnerGmailAccessToken(ctx);
  if (token.accountId !== account.id) {
    throw new GmailRequestError('conflict', 'The Gmail account changed.');
  }
  return { accessToken: token.accessToken, accountId: account.id, fromEmail: account.emailAddress };
}

/** Match by exact provider ID first. A filename fallback must identify exactly one file. */
export function selectGmailAttachment(
  listed: ReturnType<typeof listGmailMessageAttachments>,
  request: ConversationEmailAttachmentRequest,
) {
  if (request.attachmentId)
    return listed.find((item) => item.attachmentId === request.attachmentId);
  if (!request.filename) return undefined;
  const normalize = (name: string) =>
    name.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
  const exact = listed.filter((item) => item.filename === request.filename);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  const matched = listed.filter(
    (item) => normalize(item.filename) === normalize(request.filename!),
  );
  return matched.length === 1 ? matched[0] : undefined;
}

async function resolveGmailAttachment(
  accessToken: string,
  request: ConversationEmailAttachmentRequest,
): Promise<
  | { ok: true; attachment: OutboundAttachment; filename: string; sizeBytes: number }
  | { ok: false; item: ConversationEmailAttachmentManifestItem }
> {
  if (!request.sourceMessageId) {
    return {
      ok: false,
      item: {
        key: request.key,
        filename: request.filename ?? 'attachment',
        sizeBytes: null,
        status: 'failed',
        reason: 'Gmail source message id is missing.',
      },
    };
  }
  let message;
  try {
    message = await getMessage({ accessToken, messageId: request.sourceMessageId });
  } catch {
    return {
      ok: false,
      item: {
        key: request.key,
        filename: request.filename ?? 'attachment',
        sizeBytes: null,
        status: 'failed',
        reason: 'Gmail source message could not be read.',
      },
    };
  }
  const listed = listGmailMessageAttachments(message);
  const match = selectGmailAttachment(listed, request);
  if (!match) {
    return {
      ok: false,
      item: {
        key: request.key,
        filename: request.filename ?? 'attachment',
        sizeBytes: null,
        status: 'failed',
        reason: 'Gmail attachment was not found on the source message.',
      },
    };
  }
  if ((match.sizeBytes ?? 0) > GMAIL_FORWARD_MAX_SINGLE_ATTACHMENT_BYTES) {
    return {
      ok: false,
      item: {
        key: request.key,
        filename: match.filename,
        sizeBytes: match.sizeBytes,
        status: 'failed',
        reason: 'Attachment exceeds the size limit.',
      },
    };
  }
  try {
    const fetched = await getAttachment({
      accessToken,
      messageId: request.sourceMessageId,
      attachmentId: match.attachmentId,
    });
    const bytes = Buffer.from(fetched.data, 'base64url');
    if (bytes.length > GMAIL_FORWARD_MAX_SINGLE_ATTACHMENT_BYTES) {
      return {
        ok: false,
        item: {
          key: request.key,
          filename: match.filename,
          sizeBytes: bytes.length,
          status: 'failed',
          reason: 'Attachment exceeds the size limit.',
        },
      };
    }
    return {
      ok: true,
      filename: match.filename,
      sizeBytes: bytes.length,
      attachment: {
        filename: match.filename,
        mimeType: match.mimeType,
        content: bytes,
        disposition: 'attachment',
      },
    };
  } catch {
    return {
      ok: false,
      item: {
        key: request.key,
        filename: match.filename,
        sizeBytes: match.sizeBytes,
        status: 'failed',
        reason: 'Gmail attachment bytes could not be fetched.',
      },
    };
  }
}

/** Read private stored PDFs in the signed-in actor's scope, never a URL or bytes from the model. */
async function resolveCorePdf(
  ctx: Context,
  request: ConversationEmailAttachmentRequest,
): ReturnType<typeof resolveGmailAttachment> {
  const unavailable = (reason: string) => ({
    ok: false as const,
    item: {
      key: request.key,
      filename: request.filename ?? 'PDF report',
      sizeBytes: null,
      status: 'failed' as const,
      reason,
    },
  });
  if (
    !isAttachmentsEnabled() ||
    !request.attachmentId ||
    !ATTACHMENT_ID.test(request.attachmentId)
  ) {
    return unavailable('Stored PDF is unavailable.');
  }
  const storage = getAttachmentStorage();
  if (!storage) return unavailable('Attachment storage is unavailable.');
  const actor = { organizationId: ctx.owner.organizationId, actorId: ctx.owner.ownerId };
  try {
    const id = request.attachmentId;
    const metadata = await getCoreAttachment(ctx.db, actor, id);
    if (
      !metadata?.available ||
      metadata.origin !== 'assistant_result' ||
      metadata.producer !== 'browser-pdf' ||
      metadata.contentType !== 'application/pdf'
    ) {
      return unavailable('Stored PDF was not found or has expired.');
    }
    if (metadata.byteSize > GMAIL_FORWARD_MAX_SINGLE_ATTACHMENT_BYTES) {
      return unavailable('Attachment exceeds the size limit.');
    }
    const file = await storage.get(storageKeyFor(actor.organizationId, actor.actorId, id));
    if (
      !file ||
      file.bytes.length !== metadata.byteSize ||
      detectContentType(file.bytes) !== 'application/pdf' ||
      createHash('sha256').update(file.bytes).digest('hex') !== metadata.sha256
    ) {
      return unavailable('Stored PDF could not be verified.');
    }
    const bytes = Buffer.from(file.bytes);
    return {
      ok: true,
      filename: metadata.fileName,
      sizeBytes: bytes.length,
      attachment: {
        filename: metadata.fileName,
        mimeType: 'application/pdf',
        content: bytes,
        disposition: 'attachment',
      },
    };
  } catch {
    return unavailable('Stored PDF could not be read.');
  }
}

async function assembleAttachments(
  ctx: Context,
  accessToken: string,
  requests: readonly ConversationEmailAttachmentRequest[],
): Promise<{
  outbound: OutboundAttachment[];
  resolved: Array<{ key: string; filename: string; sizeBytes: number }>;
  blocked: ConversationEmailAttachmentManifestItem[];
}> {
  if (requests.length > GMAIL_FORWARD_MAX_ATTACHMENTS) {
    throw new GmailRequestError('validation', 'Too many attachments.');
  }
  const outbound: OutboundAttachment[] = [];
  const resolved: Array<{ key: string; filename: string; sizeBytes: number }> = [];
  const blocked: ConversationEmailAttachmentManifestItem[] = [];
  let total = 0;
  for (const request of requests) {
    if (request.source !== 'gmail' && request.source !== 'core') {
      blocked.push({
        key: request.key,
        filename: request.filename ?? request.source,
        sizeBytes: null,
        status: 'not_retrievable',
        reason: PARAGON_REASON,
      });
      continue;
    }
    const fetched =
      request.source === 'core'
        ? await resolveCorePdf(ctx, request)
        : await resolveGmailAttachment(accessToken, request);
    if (!fetched.ok) {
      blocked.push(fetched.item);
      continue;
    }
    total += fetched.sizeBytes;
    if (total > GMAIL_FORWARD_MAX_ATTACHMENT_TOTAL_BYTES) {
      throw new GmailRequestError('validation', 'Attachments exceed the total size limit.');
    }
    outbound.push(fetched.attachment);
    resolved.push({
      key: request.key,
      filename: fetched.filename,
      sizeBytes: fetched.sizeBytes,
    });
  }
  return { outbound, resolved, blocked };
}

function addresses(values: string[]) {
  return values.map((email) => {
    try {
      return { email: assertValidAddressSpec(email, 'recipient') };
    } catch {
      throw new GmailRequestError('validation', 'Correct the recipient email addresses.');
    }
  });
}

async function findInheritedGmailDraftId(
  ctx: Context,
  requestId: string,
  replyToMessageId: string | null,
): Promise<string | null> {
  const request = await ctx.db.coreRequest.findFirst({
    where: {
      id: requestId,
      organizationId: ctx.owner.organizationId,
      actorId: ctx.owner.ownerId,
    },
    select: { parentId: true },
  });
  let parentId = request?.parentId ?? null;
  for (let step = 0; step < 20 && parentId; step += 1) {
    const rows = await ctx.db.coreAuditEvent.findMany({
      where: {
        organizationId: ctx.owner.organizationId,
        requestId: parentId,
        action: 'step6_answer',
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { note: true },
    });
    for (const row of rows) {
      const draft = decodeConversationEmailDraft(row.note);
      if (
        draft?.gmailDraftId &&
        !draft.gmailDraftMissing &&
        draft.replyToMessageId === replyToMessageId
      ) {
        return draft.gmailDraftId;
      }
    }
    const parent = await ctx.db.coreRequest.findFirst({
      where: {
        id: parentId,
        organizationId: ctx.owner.organizationId,
        actorId: ctx.owner.ownerId,
      },
      select: { parentId: true },
    });
    parentId = parent?.parentId ?? null;
  }
  return null;
}

export async function saveConversationGmailDraft(
  ctx: Context,
  requestId: string,
  input: {
    from: string;
    draft: unknown;
    recreate?: boolean;
  },
) {
  const record = await loadConversationEmailDraftRecord(ctx, requestId);
  if (record.ledger) return readConversationEmailDraft(ctx, requestId);
  const parsed = parseConversationEmailDraft(input.draft);
  if (!parsed || parsed.replyToMessageId !== record.original.replyToMessageId) {
    throw new GmailRequestError('validation', 'Invalid or mismatched email draft.');
  }
  if (!parsed.to.length || !parsed.subject.trim()) {
    throw new GmailRequestError('validation', 'A recipient and subject are required.');
  }
  const current = record.final ?? record.original;
  const requests = parsed.attachments ?? current.attachments ?? [];
  const draft: ConversationEmailDraft = {
    ...parsed,
    attachments: requests,
    gmailDraftId: parsed.gmailDraftId ?? current.gmailDraftId ?? null,
    gmailMessageId: parsed.gmailMessageId ?? current.gmailMessageId ?? null,
    gmailThreadId: parsed.gmailThreadId ?? current.gmailThreadId ?? null,
  };

  const capability = await requireComposeCapability(ctx);
  if (!capability) {
    const pending = {
      ...draft,
      manifest: requestedManifest(requests),
    };
    await persistConversationEmailDraftEnvelope(ctx, requestId, pending);
    return {
      ...(await readConversationEmailDraft(ctx, requestId)),
      gmailSaveStatus: 'permission_needed' as const,
      gmailSaveMessage: GMAIL_DRAFT_PERMISSION_NEEDED,
    };
  }
  if (record.account?.emailAddress !== input.from) {
    throw new GmailRequestError(
      'conflict',
      'The connected email account changed. Reopen the draft.',
    );
  }

  let existingDraftId = draft.gmailDraftId ?? null;
  if (!existingDraftId && !input.recreate) {
    existingDraftId = await findInheritedGmailDraftId(ctx, requestId, draft.replyToMessageId);
  }
  if (current.gmailDraftMissing && !input.recreate) {
    return {
      ...(await readConversationEmailDraft(ctx, requestId)),
      gmailSaveStatus: 'missing' as const,
      gmailSaveMessage: GMAIL_DRAFT_GONE,
    };
  }
  if (input.recreate) {
    existingDraftId = null;
  }

  const assembled = await assembleAttachments(ctx, capability.accessToken, requests);
  const to = addresses(draft.to);
  const recipients = {
    additionalTo: to.slice(1),
    cc: addresses(draft.cc),
    bcc: addresses(draft.bcc),
  };

  let threadId: string | undefined;
  let mimeMessage: Parameters<typeof buildMimeMessage>[0];
  if (draft.replyToMessageId) {
    const source = await getMessage({
      accessToken: capability.accessToken,
      messageId: draft.replyToMessageId,
    });
    const built = buildGmailReply({
      from: { email: capability.fromEmail },
      to: to[0]!,
      textBody: draft.body,
      source,
    });
    if (!built.ok) throw new GmailRequestError('validation', 'Reply source unavailable.');
    if (built.message.subject !== draft.subject) {
      throw new GmailRequestError(
        'validation',
        'Use the original reply subject to preserve the Gmail thread.',
      );
    }
    threadId = built.threadId;
    mimeMessage = {
      ...built.message,
      to: to[0]!,
      subject: draft.subject,
      textBody: draft.body,
      ...recipients,
      attachments: assembled.outbound,
    };
  } else {
    mimeMessage = {
      from: { email: capability.fromEmail },
      to: to[0]!,
      subject: draft.subject,
      textBody: draft.body,
      ...recipients,
      attachments: assembled.outbound,
    };
  }

  const rawMime = buildMimeMessage(mimeMessage);
  const raw = toBase64Url(rawMime);
  const useUpload = shouldUseGmailDraftUpload(Buffer.byteLength(rawMime, 'utf8'));

  let saved;
  try {
    saved = existingDraftId
      ? await updateDraft({
          accessToken: capability.accessToken,
          draftId: existingDraftId,
          raw,
          rawMime,
          threadId,
          useUpload,
        })
      : await createDraft({
          accessToken: capability.accessToken,
          raw,
          rawMime,
          threadId,
          useUpload,
        });
  } catch (error) {
    if (error instanceof GmailDraftNotFoundError) {
      const missing = { ...draft, gmailDraftMissing: true, gmailDraftId: existingDraftId };
      await persistConversationEmailDraftEnvelope(ctx, requestId, missing);
      return {
        ...(await readConversationEmailDraft(ctx, requestId)),
        gmailSaveStatus: 'missing' as const,
        gmailSaveMessage: GMAIL_DRAFT_GONE,
      };
    }
    throw error;
  }

  const draftId = saved.id;
  if (!draftId) throw new GmailRequestError('conflict', 'Gmail did not return a draft id.');
  let verified;
  try {
    verified = await getDraft({ accessToken: capability.accessToken, draftId });
  } catch (error) {
    if (error instanceof GmailDraftNotFoundError) {
      const missing = { ...draft, gmailDraftMissing: true, gmailDraftId: draftId };
      await persistConversationEmailDraftEnvelope(ctx, requestId, missing);
      return {
        ...(await readConversationEmailDraft(ctx, requestId)),
        gmailSaveStatus: 'missing' as const,
        gmailSaveMessage: GMAIL_DRAFT_GONE,
      };
    }
    throw error;
  }

  const savedParts: Array<{ filename: string; sizeBytes: number; attachmentId?: string }> = [];
  walkDraftParts(verified.message?.payload, savedParts);
  const reconciled = reconcileDraftAttachments({
    requested: assembled.resolved,
    savedParts,
  });
  const manifest = [...reconciled, ...assembled.blocked];
  const allRequestedAttached = requests.every((item) =>
    manifest.some((row) => row.key === item.key && row.status === 'attached'),
  );
  const next: ConversationEmailDraft = {
    ...draft,
    gmailDraftId: verified.id ?? draftId,
    gmailMessageId: verified.message?.id ?? saved.message?.id ?? null,
    gmailThreadId: verified.message?.threadId ?? threadId ?? null,
    gmailDraftMissing: false,
    attachments: requests,
    manifest,
  };
  await persistConversationEmailDraftEnvelope(ctx, requestId, next);
  const state = await readConversationEmailDraft(ctx, requestId);
  if (!allRequestedAttached) {
    return {
      ...state,
      gmailSaveStatus: 'incomplete' as const,
      gmailSaveMessage: 'Gmail draft saved, but some attachments could not be confirmed.',
    };
  }
  return {
    ...state,
    gmailSaveStatus: 'saved' as const,
    gmailSaveMessage: GMAIL_DRAFT_SAVED,
  };
}

export async function removeConversationGmailDraftAttachment(
  ctx: Context,
  requestId: string,
  input: { from: string; key: string; draft: unknown },
) {
  const parsed = parseConversationEmailDraft(input.draft);
  if (!parsed) throw new GmailRequestError('validation', 'Invalid or mismatched email draft.');
  const attachments = (parsed.attachments ?? []).filter((item) => item.key !== input.key);
  return saveConversationGmailDraft(ctx, requestId, {
    from: input.from,
    draft: { ...parsed, attachments },
  });
}

export async function replaceConversationGmailDraftAttachment(
  ctx: Context,
  requestId: string,
  input: { from: string; key: string; replacement: unknown; draft: unknown },
) {
  const parsed = parseConversationEmailDraft(input.draft);
  const replacement = parseConversationEmailDraft({
    ...parsed,
    attachments: [input.replacement],
  })?.attachments?.[0];
  if (!parsed || !replacement) {
    throw new GmailRequestError('validation', 'Invalid attachment replacement.');
  }
  const attachments = (parsed.attachments ?? []).map((item) =>
    item.key === input.key ? { ...replacement, key: input.key } : item,
  );
  if (!attachments.some((item) => item.key === input.key)) {
    attachments.push({ ...replacement, key: input.key });
  }
  return saveConversationGmailDraft(ctx, requestId, {
    from: input.from,
    draft: { ...parsed, attachments },
  });
}

export async function streamConversationGmailDraftAttachment(
  ctx: Context,
  requestId: string,
  key: string,
): Promise<{ filename: string; mimeType: string; bytes: Buffer }> {
  const record = await loadConversationEmailDraftRecord(ctx, requestId);
  const draft = record.final ?? record.original;
  const item = (draft.manifest ?? []).find(
    (entry) => entry.key === key && entry.status === 'attached',
  );
  if (!draft.gmailDraftId || !draft.gmailMessageId || !item?.draftAttachmentId) {
    throw new GmailRequestError('not_found', 'Draft attachment was not found.');
  }
  const capability = await requireComposeCapability(ctx);
  if (!capability) {
    throw new GmailRequestError('conflict', GMAIL_DRAFT_PERMISSION_NEEDED);
  }
  try {
    await getDraft({ accessToken: capability.accessToken, draftId: draft.gmailDraftId });
  } catch (error) {
    if (error instanceof GmailDraftNotFoundError) {
      throw new GmailRequestError('not_found', GMAIL_DRAFT_GONE);
    }
    throw error;
  }
  const fetched = await getAttachment({
    accessToken: capability.accessToken,
    messageId: draft.gmailMessageId,
    attachmentId: item.draftAttachmentId,
  });
  return {
    filename: item.filename,
    mimeType: 'application/octet-stream',
    bytes: Buffer.from(fetched.data, 'base64url'),
  };
}

export async function conversationGmailDraftCardExtras(
  ctx: Context,
  draft: ConversationEmailDraft,
): Promise<{
  composeEnabled: boolean;
  gmailSaveStatus: 'idle' | 'saved' | 'permission_needed' | 'missing' | 'incomplete';
  gmailSaveMessage: string | null;
  gmailDraftUrl: string | null;
  attached: ConversationEmailAttachmentManifestItem[];
  notAttached: ConversationEmailAttachmentManifestItem[];
}> {
  const runtime = await loadDbRuntime();
  const account = await runtime.getCommunicationAccountByOrganization(
    ctx.db,
    ctx.owner.organizationId,
  );
  let composeEnabled = false;
  if (account?.status === 'connected') {
    const credential = await runtime.getGmailOAuthCredentialByAccountId(
      ctx.db,
      ctx.owner.organizationId,
      account.id,
    );
    composeEnabled = parseGrantedScopes(credential?.grantedScopes).canCompose;
  }
  const manifest = draft.manifest ?? requestedManifest(draft.attachments ?? []);
  const attached = manifest.filter((item) => item.status === 'attached');
  const notAttached = manifest.filter((item) => item.status !== 'attached');
  if (draft.gmailDraftMissing) {
    return {
      composeEnabled,
      gmailSaveStatus: 'missing',
      gmailSaveMessage: GMAIL_DRAFT_GONE,
      gmailDraftUrl: null,
      attached,
      notAttached,
    };
  }
  if (!composeEnabled) {
    return {
      composeEnabled,
      gmailSaveStatus: 'permission_needed',
      gmailSaveMessage: GMAIL_DRAFT_PERMISSION_NEEDED,
      gmailDraftUrl: null,
      attached,
      notAttached,
    };
  }
  // An inherited draft ID is only the previous Gmail save, not confirmation of this revision.
  const url =
    draft.gmailMessageId && account?.emailAddress
      ? gmailDraftComposeUrl(draft.gmailMessageId, account.emailAddress)
      : null;
  const saved = Boolean(draft.gmailDraftId && draft.gmailMessageId && draft.manifest !== undefined);
  if (!saved || manifest.some((item) => item.status === 'requested')) {
    return {
      composeEnabled,
      gmailSaveStatus: 'idle',
      gmailSaveMessage: draft.gmailDraftId ? 'Changes not yet saved to Gmail.' : null,
      gmailDraftUrl: url,
      attached,
      notAttached,
    };
  }
  const confirmed = (draft.attachments ?? []).every((item) =>
    attached.some((row) => row.key === item.key),
  );
  return {
    composeEnabled,
    gmailSaveStatus: confirmed ? 'saved' : 'incomplete',
    gmailSaveMessage: confirmed
      ? GMAIL_DRAFT_SAVED
      : 'Gmail draft saved, but some attachments could not be confirmed.',
    gmailDraftUrl: url,
    attached,
    notAttached,
  };
}
