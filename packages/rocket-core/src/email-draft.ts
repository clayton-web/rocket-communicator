// Conversation drafts are data, never authority to send. Reuse the retained answer
// envelope so a draft and its edits expire with the conversation.
const PREFIX = 'ROCKET_EMAIL_DRAFT_V1\n';
const MAX_NOTE = 8000;

export interface ConversationEmailDraft {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  replyToMessageId: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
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
      (typeof replyToMessageId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(replyToMessageId)))
  )
    return null;
  const parsed = { to, cc, bcc, subject, body, replyToMessageId };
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
  return [
    'Email draft (delivery status is shown in the composer)',
    draft.to.length ? 'To: ' + draft.to.join(', ') : 'To: [add recipient]',
    ...(draft.cc.length ? ['Cc: ' + draft.cc.join(', ')] : []),
    ...(draft.bcc.length ? ['Bcc: ' + draft.bcc.join(', ')] : []),
    'Subject: ' + draft.subject,
    '',
    draft.body,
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
  return [
    'Email delivery: ' + delivery,
    ...(draft.replyToMessageId ? ['Reply Gmail message ID: ' + draft.replyToMessageId] : []),
    conversationEmailDraftText(draft),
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
