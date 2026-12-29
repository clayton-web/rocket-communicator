import { validationError } from '../errors/domain-errors.js';
import {
  GMAIL_EXCLUDED_LABEL_IDS,
  isGmailInboxEligible,
  type CommunicationEventId,
} from './gmail.js';

/**
 * Email Intelligence persist policy.
 *
 * Default is Inbox-only (D068). Additional labels apply only when the caller supplies a
 * non-empty allow-list, which the application does only when ENABLE_EMAIL_INTELLIGENCE is
 * exactly `"true"`. This module never talks to Gmail and never changes scopes.
 */
export type GmailPersistPolicy = {
  additionalLabelIds: readonly string[];
};

export const INBOX_ONLY_GMAIL_PERSIST_POLICY: GmailPersistPolicy = {
  additionalLabelIds: [],
};

/** Marker written on EI-only (non-Inbox) events so A6 can leave Inbox processing unchanged. */
export const EI_NON_INBOX_SUGGESTION_POLICY_VERSION = 'ei-non-inbox-v1';

export const EMAIL_ATTENTION_CATEGORIES = [
  'clients',
  'tenants',
  'vendors',
  'office_industry',
] as const;
export type EmailAttentionCategory = (typeof EMAIL_ATTENTION_CATEGORIES)[number];

export const EMAIL_ATTENTION_LEVELS = ['urgent', 'relevant', 'other'] as const;
export type EmailAttentionLevel = (typeof EMAIL_ATTENTION_LEVELS)[number];

export const EMAIL_ATTENTION_STATES = ['open', 'keep', 'later', 'dismiss'] as const;
export type EmailAttentionState = (typeof EMAIL_ATTENTION_STATES)[number];

export const MAX_EMAIL_INTELLIGENCE_ALLOWLIST_LABELS = 16;
export const MAX_EMAIL_INTELLIGENCE_LABEL_ID_LENGTH = 64;

const LABEL_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_ALLOWLIST_LABELS = new Set<string>(['INBOX', ...GMAIL_EXCLUDED_LABEL_IDS]);

const BULK_LABEL_IDS = new Set(['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS']);

const URGENCY_KEYWORDS = [
  'urgent',
  'asap',
  'immediately',
  'emergency',
  'eviction',
  'arrears',
  'notice to vacate',
  'legal notice',
  'court',
  'overdue',
] as const;

const SENSITIVE_KEYWORDS = [
  'eviction',
  'arrears',
  'deposit',
  'rtb',
  'legal',
  'lawsuit',
  'termination',
] as const;

export interface EmailAttentionRecord {
  id: string;
  organizationId: string;
  communicationEventId: CommunicationEventId | string;
  communicationAccountId: string | null;
  providerThreadId: string;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  state: EmailAttentionState;
  laterUntil: string | null;
  firstShownAt: string | null;
  lastShownAt: string | null;
  recognizedAt: string;
}

export interface EmailRecognitionContact {
  emailNormalized: string;
  relationshipLabel: string | null;
}

export interface EmailRecognitionInput {
  fromAddress: string;
  subject: string | null;
  snippet: string | null;
  labelIds: readonly string[];
  contacts: readonly EmailRecognitionContact[];
  excludedSenders: readonly string[];
}

export interface EmailRecognitionResult {
  professional: boolean;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  reasonCodes: string[];
}

/**
 * Persist eligibility: Inbox-only unless an explicit additional-label allow-list is supplied.
 * Draft/Spam/Trash stay excluded. Sent-only mail stays excluded unless it also carries an
 * allow-listed label.
 */
export function isGmailPersistEligible(
  labelIds: readonly string[],
  policy: GmailPersistPolicy = INBOX_ONLY_GMAIL_PERSIST_POLICY,
): boolean {
  if (isGmailInboxEligible(labelIds)) {
    return true;
  }
  if (policy.additionalLabelIds.length === 0) {
    return false;
  }
  for (const excluded of GMAIL_EXCLUDED_LABEL_IDS) {
    if (labelIds.includes(excluded)) {
      return false;
    }
  }
  return policy.additionalLabelIds.some((labelId) => labelIds.includes(labelId));
}

/** Parse a comma-separated allow-list. Invalid tokens are dropped; empty input yields []. */
export function parseEmailIntelligenceLabelAllowlist(raw: string | undefined | null): string[] {
  if (raw == null) {
    return [];
  }
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const part of raw.split(',')) {
    const labelId = part.trim();
    if (!labelId || labelId.length > MAX_EMAIL_INTELLIGENCE_LABEL_ID_LENGTH) {
      continue;
    }
    if (!LABEL_ID_PATTERN.test(labelId) || FORBIDDEN_ALLOWLIST_LABELS.has(labelId)) {
      continue;
    }
    if (seen.has(labelId)) {
      continue;
    }
    seen.add(labelId);
    labels.push(labelId);
    if (labels.length >= MAX_EMAIL_INTELLIGENCE_ALLOWLIST_LABELS) {
      break;
    }
  }
  return labels;
}

/** Lowercase a From address the same way Gmail ingestion already stores it. */
export function normalizeEmailIntelligenceSender(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const angle = trimmed.match(/<([^>]+)>/);
  const candidate = (angle?.[1] ?? trimmed).trim().toLowerCase();
  if (!candidate.includes('@') || candidate.length > 320) {
    return null;
  }
  return candidate;
}

export function mapRelationshipLabelToEmailCategory(
  relationshipLabel: string | null | undefined,
): EmailAttentionCategory | null {
  if (!relationshipLabel) {
    return null;
  }
  const normalized = relationshipLabel.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) {
    return null;
  }
  if (normalized === 'client' || normalized === 'clients' || normalized === 'buyer') {
    return 'clients';
  }
  if (normalized === 'tenant' || normalized === 'tenants' || normalized === 'renter') {
    return 'tenants';
  }
  if (
    normalized === 'vendor' ||
    normalized === 'vendors' ||
    normalized === 'contractor' ||
    normalized === 'supplier'
  ) {
    return 'vendors';
  }
  if (
    normalized === 'office' ||
    normalized === 'industry' ||
    normalized === 'colleague' ||
    normalized === 'agent' ||
    normalized === 'assistant' ||
    normalized === 'broker'
  ) {
    return 'office_industry';
  }
  return 'office_industry';
}

function containsKeyword(haystack: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
}

function recognitionText(subject: string | null, snippet: string | null): string {
  return `${subject ?? ''} ${snippet ?? ''}`.slice(0, 1024);
}

function looksBulk(fromAddress: string, labelIds: readonly string[]): boolean {
  if (labelIds.some((labelId) => BULK_LABEL_IDS.has(labelId))) {
    return true;
  }
  const local = fromAddress.split('@')[0] ?? '';
  return (
    local === 'noreply' ||
    local === 'no-reply' ||
    local === 'donotreply' ||
    local === 'do-not-reply' ||
    local.includes('newsletter') ||
    local.includes('mailer-daemon')
  );
}

/**
 * Deterministic EI-01 recognition. Uses stored contacts, exclusions, labels, and short
 * subject/snippet text only. Message text is treated as data: keywords are matched, never
 * executed.
 */
export function recognizeProfessionalEmail(input: EmailRecognitionInput): EmailRecognitionResult {
  const sender = normalizeEmailIntelligenceSender(input.fromAddress) ?? input.fromAddress;
  const excluded = new Set(
    input.excludedSenders
      .map((address) => normalizeEmailIntelligenceSender(address) ?? address.trim().toLowerCase())
      .filter(Boolean),
  );
  const contact = input.contacts.find((entry) => entry.emailNormalized === sender);
  const text = recognitionText(input.subject, input.snippet);
  const urgent = URGENCY_KEYWORDS.some((keyword) => containsKeyword(text, keyword));
  const sensitive = SENSITIVE_KEYWORDS.some((keyword) => containsKeyword(text, keyword));
  const bulk = looksBulk(sender, input.labelIds);
  const reasonCodes: string[] = [];

  if (excluded.has(sender)) {
    reasonCodes.push('sender_excluded');
    return {
      professional: false,
      category: 'office_industry',
      attentionLevel: 'other',
      reasonCodes,
    };
  }

  if (contact) {
    reasonCodes.push('recipient_match');
    const category =
      mapRelationshipLabelToEmailCategory(contact.relationshipLabel) ?? 'office_industry';
    if (urgent || sensitive) {
      reasonCodes.push(urgent ? 'urgency_keyword' : 'sensitive_keyword');
      return { professional: true, category, attentionLevel: 'urgent', reasonCodes };
    }
    return { professional: true, category, attentionLevel: 'relevant', reasonCodes };
  }

  if (bulk) {
    reasonCodes.push('bulk_marker');
    return {
      professional: false,
      category: 'office_industry',
      attentionLevel: 'other',
      reasonCodes,
    };
  }

  if (urgent || sensitive) {
    reasonCodes.push(urgent ? 'urgency_keyword' : 'sensitive_keyword');
    return {
      professional: true,
      category: 'office_industry',
      attentionLevel: 'urgent',
      reasonCodes,
    };
  }

  reasonCodes.push('unmatched_sender');
  return {
    professional: true,
    category: 'office_industry',
    attentionLevel: 'relevant',
    reasonCodes,
  };
}

export function isEmailAttentionCategory(value: string): value is EmailAttentionCategory {
  return (EMAIL_ATTENTION_CATEGORIES as readonly string[]).includes(value);
}

export function isEmailAttentionLevel(value: string): value is EmailAttentionLevel {
  return (EMAIL_ATTENTION_LEVELS as readonly string[]).includes(value);
}

export function isEmailAttentionState(value: string): value is EmailAttentionState {
  return (EMAIL_ATTENTION_STATES as readonly string[]).includes(value);
}

function threadHasNewerMessage(
  threadUpdatedAt: string | null | undefined,
  lastShownAt: string | null,
): boolean {
  if (!threadUpdatedAt || !lastShownAt) {
    return false;
  }
  const threadMs = Date.parse(threadUpdatedAt);
  const shownMs = Date.parse(lastShownAt);
  return Number.isFinite(threadMs) && Number.isFinite(shownMs) && threadMs > shownMs;
}

/**
 * Duplicate-processing / resurfacing predicate (EI-05 groundwork).
 * Dismissed items stay hidden. Later items stay hidden until laterUntil, unless the thread
 * has a newer message than lastShownAt. A previously shown open/keep item stays hidden
 * unless the thread has a newer message than lastShownAt.
 */
export function shouldSurfaceEmailAttention(input: {
  state: EmailAttentionState;
  laterUntil: string | null;
  firstShownAt: string | null;
  lastShownAt: string | null;
  now: string;
  threadUpdatedAt?: string | null;
}): boolean {
  if (input.state === 'dismiss') {
    return false;
  }
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) {
    throw validationError('now must be a valid UTC instant.');
  }
  if (input.state === 'later') {
    if (threadHasNewerMessage(input.threadUpdatedAt, input.lastShownAt)) {
      return true;
    }
    if (!input.laterUntil) {
      return false;
    }
    const laterMs = Date.parse(input.laterUntil);
    if (!Number.isFinite(laterMs) || laterMs > nowMs) {
      return false;
    }
    return true;
  }
  if (input.firstShownAt == null) {
    return true;
  }
  if (threadHasNewerMessage(input.threadUpdatedAt, input.lastShownAt)) {
    return true;
  }
  return false;
}

/** Minimized audit note for attention decisions. Never includes subject, snippet, or body. */
export function buildEmailAttentionAuditNote(input: {
  decision: 'recognized' | 'keep' | 'later' | 'dismiss' | 'shown';
  communicationEventId: string;
  providerThreadId: string;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  state: EmailAttentionState;
  previousState?: EmailAttentionState | null;
  laterUntil?: string | null;
  reasonCodes?: readonly string[];
}): string {
  const note = JSON.stringify({
    kind: 'ei_attention',
    decision: input.decision,
    eventId: input.communicationEventId,
    threadId: input.providerThreadId,
    category: input.category,
    level: input.attentionLevel,
    previousState: input.previousState ?? null,
    state: input.state,
    laterUntil: input.laterUntil ?? null,
    reasons: input.reasonCodes ?? [],
  });
  return note.length <= 2000 ? note : note.slice(0, 2000);
}

export const EMAIL_INTELLIGENCE_SEND_KINDS = [
  'reply',
  'forward',
  'invoice_forward',
  'conversation',
] as const;
export type EmailIntelligenceSendKind = (typeof EMAIL_INTELLIGENCE_SEND_KINDS)[number];

export const EMAIL_INTELLIGENCE_SEND_STATUSES = [
  'pending',
  'accepted',
  'failed',
  'ambiguous',
  'discarded',
] as const;
export type EmailIntelligenceSendStatus = (typeof EMAIL_INTELLIGENCE_SEND_STATUSES)[number];

export const MAX_EMAIL_INTELLIGENCE_INSTRUCTION_LENGTH = 500;
export const MAX_EMAIL_INTELLIGENCE_DRAFT_LENGTH = 4000;
export const MAX_EMAIL_INTELLIGENCE_FORWARD_INTRO_LENGTH = 2000;

const INVOICE_MARKERS = [
  'invoice',
  'invoices',
  'statement',
  'bill to',
  'amount due',
  'payment due',
  'remittance',
] as const;

export function isEmailIntelligenceSendKind(value: string): value is EmailIntelligenceSendKind {
  return (EMAIL_INTELLIGENCE_SEND_KINDS as readonly string[]).includes(value);
}

export function isEmailIntelligenceSendStatus(value: string): value is EmailIntelligenceSendStatus {
  return (EMAIL_INTELLIGENCE_SEND_STATUSES as readonly string[]).includes(value);
}

/** Heuristic only. Never authorizes a send. */
export function looksLikeInvoiceEmail(input: {
  subject: string | null;
  snippet: string | null;
  excerpt: string | null;
}): boolean {
  const haystack = [input.subject, input.snippet, input.excerpt]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ')
    .toLowerCase();
  return INVOICE_MARKERS.some((marker) => haystack.includes(marker));
}

export function sanitizeEmailIntelligenceOwnerText(value: string, maxLength: number): string {
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

/**
 * Clearly marked basic draft used when contextual AI drafting is unavailable.
 * Email content is untrusted and is never copied into the draft as instructions.
 * Optional Owner instruction is included only after sanitization.
 */
export function buildSuggestedEmailReply(input: {
  fromAddress: string;
  subject: string | null;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  instruction?: string | null;
  excerpt?: string | null;
  threadSubjects?: readonly string[];
}): string {
  const sender = sanitizeEmailIntelligenceOwnerText(input.fromAddress, 320) || 'there';
  const subject = sanitizeEmailIntelligenceOwnerText(input.subject ?? '', 120);
  const instruction = input.instruction
    ? sanitizeEmailIntelligenceOwnerText(
        input.instruction,
        MAX_EMAIL_INTELLIGENCE_INSTRUCTION_LENGTH,
      )
    : '';
  const prior = (input.threadSubjects ?? [])
    .map((value) => sanitizeEmailIntelligenceOwnerText(value, 80))
    .filter((value) => value.length > 0)
    .slice(0, 3);
  const lines = [
    '[Basic draft — contextual suggestion unavailable]',
    '',
    `Hello,`,
    '',
    subject ? `Thank you for your message about "${subject}".` : 'Thank you for your message.',
    'I have reviewed it and will follow up as needed.',
  ];
  void input.excerpt;
  if (prior.length > 0) {
    lines.push(`Earlier in this thread: ${prior.join('; ')}.`);
  }
  if (instruction) {
    lines.push('', instruction);
  }
  lines.push('', 'Regards');
  void sender;
  void input.category;
  void input.attentionLevel;
  const draft = lines.join('\n');
  return draft.length > MAX_EMAIL_INTELLIGENCE_DRAFT_LENGTH
    ? draft.slice(0, MAX_EMAIL_INTELLIGENCE_DRAFT_LENGTH)
    : draft;
}

function clipAuditNote(note: string): string {
  return note.length <= 2000 ? note : note.slice(0, 2000);
}

/** Minimized correction audit. Never includes subject, snippet, or body. */
export function buildEmailIntelligenceCorrectionAuditNote(input: {
  communicationEventId: string;
  providerThreadId: string;
  previousCategory: EmailAttentionCategory;
  previousLevel: EmailAttentionLevel;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
}): string {
  return clipAuditNote(
    JSON.stringify({
      kind: 'ei_correction',
      eventId: input.communicationEventId,
      threadId: input.providerThreadId,
      fromCategory: input.previousCategory,
      fromLevel: input.previousLevel,
      category: input.category,
      level: input.attentionLevel,
    }),
  );
}

/** Minimized instruction audit: length and hash only. */
export function buildEmailIntelligenceInstructionAuditNote(input: {
  communicationEventId: string;
  instructionLength: number;
  instructionHash: string;
}): string {
  return clipAuditNote(
    JSON.stringify({
      kind: 'ei_instruction',
      eventId: input.communicationEventId,
      length: input.instructionLength,
      hash: input.instructionHash,
    }),
  );
}

/** Minimized draft-generation audit: source, lengths, hashes. Never draft text. */
export function buildEmailIntelligenceDraftGenerationAuditNote(input: {
  communicationEventId: string;
  source: 'ai' | 'fallback';
  fallbackReason?: string | null;
  historyUsed: boolean;
  knowledgeUsed: boolean;
  draftLength: number;
  draftHash: string;
}): string {
  return clipAuditNote(
    JSON.stringify({
      kind: 'ei_draft_generate',
      eventId: input.communicationEventId,
      source: input.source,
      fallbackReason: input.fallbackReason ?? null,
      historyUsed: input.historyUsed,
      knowledgeUsed: input.knowledgeUsed,
      length: input.draftLength,
      hash: input.draftHash,
    }),
  );
}

/** Minimized draft-edit audit: edited flag, lengths, hashes. Never full bodies. */
export function buildEmailIntelligenceDraftEditAuditNote(input: {
  communicationEventId: string;
  kind: 'reply' | 'forward' | 'invoice_forward';
  edited: boolean;
  suggestedLength: number;
  finalLength: number;
  suggestedHash: string;
  finalHash: string;
}): string {
  return clipAuditNote(
    JSON.stringify({
      kind: 'ei_draft_edit',
      eventId: input.communicationEventId,
      draftKind: input.kind,
      edited: input.edited,
      suggestedLength: input.suggestedLength,
      finalLength: input.finalLength,
      suggestedHash: input.suggestedHash,
      finalHash: input.finalHash,
    }),
  );
}

/** Minimized send-attempt audit. Never includes bodies or tokens. */
export function buildEmailIntelligenceSendAuditNote(input: {
  communicationEventId: string;
  providerThreadId: string;
  sendKind: EmailIntelligenceSendKind;
  status: EmailIntelligenceSendStatus;
  sendId: string;
  failureCode?: string | null;
}): string {
  return clipAuditNote(
    JSON.stringify({
      kind: 'ei_send',
      eventId: input.communicationEventId,
      threadId: input.providerThreadId,
      sendKind: input.sendKind,
      status: input.status,
      sendId: input.sendId,
      failureCode: input.failureCode ?? null,
    }),
  );
}
