// Conversation drafts are data, never authority to send. Reuse the retained answer
// envelope so a draft and its edits expire with the conversation.
const PREFIX = 'ROCKET_EMAIL_DRAFT_V1\n';
const MAX_NOTE = 8000;
const GMAIL_ID = /^[A-Za-z0-9_-]{1,128}$/;
const ATTACHMENT_KEY = /^[A-Za-z0-9_.:-]{1,64}$/;

export type ConversationEmailAttachmentStatus =
  'requested' | 'attached' | 'missing' | 'failed' | 'not_retrievable';

export interface ConversationEmailAttachmentRequest {
  key: string;
  source: string;
  sourceMessageId?: string;
  attachmentId?: string;
  filename?: string;
}

export interface ConversationEmailAttachmentManifestItem {
  key: string;
  filename: string;
  sizeBytes: number | null;
  status: ConversationEmailAttachmentStatus;
  reason?: string;
  draftAttachmentId?: string;
}

export interface ConversationEmailDraft {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  replyToMessageId: string | null;
  gmailDraftId?: string | null;
  gmailMessageId?: string | null;
  gmailThreadId?: string | null;
  gmailDraftMissing?: boolean;
  attachments?: ConversationEmailAttachmentRequest[];
  manifest?: ConversationEmailAttachmentManifestItem[];
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function optionalGmailId(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return typeof value === 'string' && GMAIL_ID.test(value) ? value : undefined;
}

function parseAttachmentRequests(value: unknown): ConversationEmailAttachmentRequest[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const items: ConversationEmailAttachmentRequest[] = [];
  for (const [index, raw] of value.entries()) {
    const item = record(raw);
    if (!item) return null;
    const source = typeof item.source === 'string' ? item.source.trim() : '';
    if (!source || source.length > 40 || /[\x00-\x1f\x7f]/.test(source)) return null;
    const key =
      typeof item.key === 'string' && ATTACHMENT_KEY.test(item.key) ? item.key : 'att_' + index;
    const sourceMessageId =
      typeof item.sourceMessageId === 'string' && GMAIL_ID.test(item.sourceMessageId)
        ? item.sourceMessageId
        : undefined;
    const attachmentId =
      typeof item.attachmentId === 'string' &&
      item.attachmentId.length > 0 &&
      item.attachmentId.length <= 2048 &&
      !/[\x00-\x1f\x7f]/.test(item.attachmentId)
        ? item.attachmentId
        : undefined;
    const filename =
      typeof item.filename === 'string' && item.filename.trim()
        ? item.filename.trim().slice(0, 255)
        : undefined;
    if (filename && /[\x00-\x1f\x7f]/.test(filename)) return null;
    if (items.some((entry) => entry.key === key)) return null;
    items.push({
      key,
      source,
      ...(sourceMessageId ? { sourceMessageId } : {}),
      ...(attachmentId ? { attachmentId } : {}),
      ...(filename ? { filename } : {}),
    });
  }
  return items;
}

function parseManifest(value: unknown): ConversationEmailAttachmentManifestItem[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const items: ConversationEmailAttachmentManifestItem[] = [];
  const statuses = new Set(['requested', 'attached', 'missing', 'failed', 'not_retrievable']);
  for (const raw of value) {
    const item = record(raw);
    if (!item) return null;
    if (typeof item.key !== 'string' || !ATTACHMENT_KEY.test(item.key)) return null;
    if (typeof item.filename !== 'string' || !item.filename.trim() || item.filename.length > 255)
      return null;
    if (/[\x00-\x1f\x7f]/.test(item.filename)) return null;
    if (typeof item.status !== 'string' || !statuses.has(item.status)) return null;
    const sizeBytes =
      item.sizeBytes === null || item.sizeBytes === undefined
        ? null
        : typeof item.sizeBytes === 'number' &&
            Number.isInteger(item.sizeBytes) &&
            item.sizeBytes >= 0 &&
            item.sizeBytes <= 25 * 1024 * 1024
          ? item.sizeBytes
          : null;
    if (item.sizeBytes !== undefined && item.sizeBytes !== null && sizeBytes === null) return null;
    const reason =
      typeof item.reason === 'string' && item.reason.trim()
        ? item.reason.trim().slice(0, 200)
        : undefined;
    if (reason && /[\x00-\x1f\x7f]/.test(reason)) return null;
    const draftAttachmentId =
      typeof item.draftAttachmentId === 'string' &&
      item.draftAttachmentId.length > 0 &&
      item.draftAttachmentId.length <= 2048
        ? item.draftAttachmentId
        : undefined;
    items.push({
      key: item.key,
      filename: item.filename.trim(),
      sizeBytes,
      status: item.status as ConversationEmailAttachmentStatus,
      ...(reason ? { reason } : {}),
      ...(draftAttachmentId ? { draftAttachmentId } : {}),
    });
  }
  return items;
}

export function parseConversationEmailDraft(value: unknown): ConversationEmailDraft | null {
  const draft = record(value);
  if (!draft) return null;
  const addresses = (input: unknown): string[] | null => {
    if (!Array.isArray(input) || input.length > 20) return null;
    if (
      !input.every(
        (address) =>
          typeof address === 'string' &&
          address.length <= 254 &&
          /^[^\s<>@,;\x00-\x1f\x7f]+@[^\s<>@,;\x00-\x1f\x7f]+$/.test(address),
      )
    )
      return null;
    return [...input] as string[];
  };
  const to = addresses(draft.to);
  const cc = addresses(draft.cc);
  const bcc = addresses(draft.bcc);
  const { subject, body, replyToMessageId } = draft;
  if (
    !to ||
    !cc ||
    !bcc ||
    to.length + cc.length + bcc.length > 20 ||
    typeof subject !== 'string' ||
    subject.length > 300 ||
    /[\x00-\x1f\x7f]/.test(subject) ||
    typeof body !== 'string' ||
    !body.trim() ||
    body.length > 5000 ||
    /\x00/.test(body) ||
    (replyToMessageId !== null &&
      (typeof replyToMessageId !== 'string' || !GMAIL_ID.test(replyToMessageId)))
  )
    return null;
  const attachments = parseAttachmentRequests(draft.attachments);
  const manifest = parseManifest(draft.manifest);
  if (!attachments || !manifest) return null;
  const gmailDraftId = optionalGmailId(draft.gmailDraftId);
  const gmailMessageId = optionalGmailId(draft.gmailMessageId);
  const gmailThreadId = optionalGmailId(draft.gmailThreadId);
  if (
    (draft.gmailDraftId !== undefined && gmailDraftId === undefined) ||
    (draft.gmailMessageId !== undefined && gmailMessageId === undefined) ||
    (draft.gmailThreadId !== undefined && gmailThreadId === undefined)
  )
    return null;
  const parsed: ConversationEmailDraft = { to, cc, bcc, subject, body, replyToMessageId };
  if (gmailDraftId !== undefined) parsed.gmailDraftId = gmailDraftId;
  if (gmailMessageId !== undefined) parsed.gmailMessageId = gmailMessageId;
  if (gmailThreadId !== undefined) parsed.gmailThreadId = gmailThreadId;
  if (draft.gmailDraftMissing === true) parsed.gmailDraftMissing = true;
  if (draft.attachments !== undefined) parsed.attachments = attachments;
  if (draft.manifest !== undefined) parsed.manifest = manifest;
  return PREFIX.length + JSON.stringify(parsed).length <= MAX_NOTE ? parsed : null;
}

export function encodeConversationEmailDraft(value: unknown): string | null {
  const draft = parseConversationEmailDraft(value);
  return draft ? PREFIX + JSON.stringify(draft) : null;
}

export function decodeConversationEmailDraft(answer: string | null): ConversationEmailDraft | null {
  if (!answer?.startsWith(PREFIX)) return null;
  try {
    return parseConversationEmailDraft(JSON.parse(answer.slice(PREFIX.length)));
  } catch {
    return null;
  }
}

export function conversationEmailDraftText(draft: ConversationEmailDraft): string {
  const attached = (draft.manifest ?? []).filter((item) => item.status === 'attached');
  const notAttached = (draft.manifest ?? []).filter(
    (item) => item.status !== 'attached' && item.status !== 'requested',
  );
  const requested =
    draft.manifest === undefined
      ? (draft.attachments ?? []).map((item) => item.filename ?? item.source)
      : draft.manifest.filter((item) => item.status === 'requested').map((item) => item.filename);
  return [
    'Email draft (delivery status is shown in the composer)',
    draft.to.length ? 'To: ' + draft.to.join(', ') : 'To: [add recipient]',
    ...(draft.cc.length ? ['Cc: ' + draft.cc.join(', ')] : []),
    ...(draft.bcc.length ? ['Bcc: ' + draft.bcc.join(', ')] : []),
    'Subject: ' + draft.subject,
    '',
    draft.body,
    ...(attached.length ? ['', 'Attached:', ...attached.map((item) => '- ' + item.filename)] : []),
    ...(notAttached.length
      ? [
          '',
          'Not attached:',
          ...notAttached.map(
            (item) => '- ' + item.filename + (item.reason ? ' (' + item.reason + ')' : ''),
          ),
        ]
      : []),
    ...(requested.length
      ? ['', 'Requested attachments:', ...requested.map((name) => '- ' + name)]
      : []),
  ].join('\n');
}

/** Plain text for follow-up turns, distinct from the visible card and internal storage. */
export function conversationEmailDraftHistory(
  draft: ConversationEmailDraft,
  status?: string,
): string {
  const delivery =
    status === 'accepted'
      ? 'accepted by Gmail'
      : status === 'discarded'
        ? 'discarded'
        : status === 'pending' || status === 'ambiguous'
          ? 'delivery unconfirmed — do not resend'
          : status === 'failed'
            ? 'failed'
            : 'not sent';
  const attached = (draft.manifest ?? []).filter((item) => item.status === 'attached');
  const notAttached = (draft.manifest ?? []).filter((item) => item.status !== 'attached');
  return [
    'Email delivery: ' + delivery,
    ...(draft.replyToMessageId ? ['Reply Gmail message ID: ' + draft.replyToMessageId] : []),
    ...(draft.gmailDraftId ? ['Gmail draft ID: ' + draft.gmailDraftId] : []),
    ...(draft.gmailMessageId ? ['Gmail draft message ID: ' + draft.gmailMessageId] : []),
    ...(draft.gmailDraftMissing
      ? ['The previous Gmail draft is no longer available. Create a new one only if asked.']
      : []),
    conversationEmailDraftText(draft),
    ...(draft.attachments?.length
      ? ['Attachment requests for revisions: ' + JSON.stringify(draft.attachments)]
      : []),
    ...(attached.length
      ? [
          'Reconciled attached files: ' +
            attached
              .map((item) => item.filename + ' (' + (item.sizeBytes ?? 0) + ' bytes)')
              .join(', '),
        ]
      : []),
    ...(notAttached.length
      ? [
          'Not attached: ' +
            notAttached
              .map((item) => item.filename + (item.reason ? ' — ' + item.reason : ''))
              .join('; '),
        ]
      : []),
    'Never claim an attachment is attached unless it appears in the reconciled attached list.',
  ].join('\n');
}

// Persist only counts as durable telemetry; original and final drafts remain
// in the ordinary retained conversation, not in permanent learning entries.
export function conversationEmailEditMetrics(
  original: ConversationEmailDraft,
  final: ConversationEmailDraft,
) {
  return {
    changedFields: (['to', 'cc', 'bcc', 'subject', 'body'] as const).filter(
      (field) => JSON.stringify(original[field]) !== JSON.stringify(final[field]),
    ),
    originalBodyLength: original.body.length,
    finalBodyLength: final.body.length,
    originalParagraphs: original.body.trim().split(/\n\s*\n/).length,
    finalParagraphs: final.body.trim().split(/\n\s*\n/).length,
  };
}
