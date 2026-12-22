import {
  mapRelationshipLabelToEmailCategory,
  type EmailAttentionCategory,
  type EmailAttentionLevel,
  type EmailRecognitionResult,
} from './email-intelligence.js';

/**
 * Messages Intelligence recognition and privacy filters.
 *
 * Deterministic only. Reuses Email Intelligence categories, attention levels, and
 * Keep/Later/Dismiss vocabulary. Does not call a model and does not send messages.
 */

export const PERSONAL_RELATIONSHIP_LABELS = [
  'personal',
  'family',
  'friend',
  'friends',
  'private',
  'spouse',
  'partner',
  'relative',
  'household',
] as const;

const PROFESSIONAL_KEYWORDS = [
  'tenant',
  'tenants',
  'unit',
  'showing',
  'offer',
  'strata',
  'lease',
  'listing',
  'closing',
  'inspection',
  'viewing',
  'lockbox',
  'mls',
  'commission',
  'buyer',
  'seller',
  'landlord',
  'rent',
  'maintenance',
  'repair',
  'leak',
  'invoice',
  'vendor',
  'contractor',
] as const;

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

const OTP_KEYWORD =
  /\b(?:otp|one[-\s]?time\s+(?:code|password|passcode|pin)|verification\s+code|security\s+code|authentication\s+code|auth\s+code|2fa|two[-\s]?factor|login\s+code|confirmation\s+code|confirm\s+code)\b/i;
const YOUR_CODE_IS = /\byour\s+code\s+is\b/i;
const CODE_WITH_DIGITS = /\b(?:code|pin|passcode)\b[^A-Za-z0-9]{0,8}\b\d{4,8}\b/i;
const FINANCIAL_KEYWORD =
  /\b(?:fraud\s+alert|unusual\s+activity|card\s+ending|account\s+ending|transaction\s+(?:alert|of|for)|purchase\s+of\s+\$|overdraft|direct\s+deposit|declined\s+transaction|amount\s+charged)\b/i;
const MONEY_ALERT =
  /\$\d[\d,]*(?:\.\d{2})?\s+(?:was\s+)?(?:charged|spent|withdrawn|deposited|declined)/i;

export interface MessagesRecognitionContact {
  displayName: string;
  phoneNormalized: string | null;
  relationshipLabel: string | null;
}

export interface MessagesRecognitionInput {
  senderLabel: string;
  senderPhone: string | null;
  text: string;
  contacts: readonly MessagesRecognitionContact[];
}

export type MessagesIntakeExclusionReason =
  'otp_or_financial' | 'known_personal' | 'not_professional';

export interface MessagesIntakeDecision {
  persist: boolean;
  exclusionReason: MessagesIntakeExclusionReason | null;
  recognition: EmailRecognitionResult;
}

function containsKeyword(haystack: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
}

function normalizeLabel(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Canada/US NANP first, then a conservative E.164 fallback. Fail closed on ambiguity. */
export function normalizeMessagesPhoneNumber(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+${digits}`;
  }
  if (trimmed.startsWith('+') && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function looksLikeMessagesPhoneNumber(raw: string | null | undefined): boolean {
  return normalizeMessagesPhoneNumber(raw) != null;
}

export function isPersonalRelationshipLabel(label: string | null | undefined): boolean {
  const normalized = normalizeLabel(label);
  return (PERSONAL_RELATIONSHIP_LABELS as readonly string[]).includes(normalized);
}

/** Same fail-closed OTP / financial patterns used on the Android listener. */
export function isMessagesOtpOrFinancial(...parts: Array<string | null | undefined>): boolean {
  const haystack = parts.filter((part): part is string => Boolean(part && part.trim())).join(' ');
  if (!haystack) {
    return false;
  }
  return (
    OTP_KEYWORD.test(haystack) ||
    YOUR_CODE_IS.test(haystack) ||
    CODE_WITH_DIGITS.test(haystack) ||
    FINANCIAL_KEYWORD.test(haystack) ||
    MONEY_ALERT.test(haystack)
  );
}

export function matchMessagesContact(
  input: Pick<MessagesRecognitionInput, 'senderLabel' | 'senderPhone'>,
  contacts: readonly MessagesRecognitionContact[],
): MessagesRecognitionContact | null {
  const phone =
    normalizeMessagesPhoneNumber(input.senderPhone) ??
    normalizeMessagesPhoneNumber(input.senderLabel);
  if (phone) {
    const byPhone = contacts.find((contact) => contact.phoneNormalized === phone);
    if (byPhone) {
      return byPhone;
    }
  }
  const senderName = normalizeLabel(input.senderLabel);
  if (!senderName) {
    return null;
  }
  return contacts.find((contact) => normalizeLabel(contact.displayName) === senderName) ?? null;
}

/**
 * Deterministic Messages recognition. Known personal contacts are never professional.
 * Unknown senders without a professional or urgency signal stay unpersisted.
 */
export function recognizeProfessionalMessage(
  input: MessagesRecognitionInput,
): EmailRecognitionResult {
  const text = input.text.slice(0, 1024);
  const urgent = URGENCY_KEYWORDS.some((keyword) => containsKeyword(text, keyword));
  const sensitive = SENSITIVE_KEYWORDS.some((keyword) => containsKeyword(text, keyword));
  const professionalKeyword = PROFESSIONAL_KEYWORDS.some((keyword) =>
    containsKeyword(text, keyword),
  );
  const contact = matchMessagesContact(input, input.contacts);
  const reasonCodes: string[] = [];

  if (contact && isPersonalRelationshipLabel(contact.relationshipLabel)) {
    reasonCodes.push('known_personal');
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

  if (urgent || sensitive) {
    reasonCodes.push(urgent ? 'urgency_keyword' : 'sensitive_keyword');
    return {
      professional: true,
      category: 'office_industry',
      attentionLevel: 'urgent',
      reasonCodes,
    };
  }

  if (professionalKeyword) {
    reasonCodes.push('professional_keyword');
    return {
      professional: true,
      category: 'office_industry',
      attentionLevel: 'relevant',
      reasonCodes,
    };
  }

  reasonCodes.push('unmatched_sender');
  return {
    professional: false,
    category: 'office_industry',
    attentionLevel: 'other',
    reasonCodes,
  };
}

export function decideMessagesIntake(input: MessagesRecognitionInput): MessagesIntakeDecision {
  const recognition = recognizeProfessionalMessage(input);
  if (isMessagesOtpOrFinancial(input.senderLabel, input.senderPhone, input.text)) {
    return { persist: false, exclusionReason: 'otp_or_financial', recognition };
  }
  if (recognition.reasonCodes.includes('known_personal')) {
    return { persist: false, exclusionReason: 'known_personal', recognition };
  }
  if (!recognition.professional) {
    return { persist: false, exclusionReason: 'not_professional', recognition };
  }
  return { persist: true, exclusionReason: null, recognition };
}

export function buildMessagesAttentionAuditNote(input: {
  decision: 'recognized' | 'keep' | 'later' | 'dismiss' | 'shown';
  communicationEventId: string;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  state: string;
  previousState?: string | null;
  laterUntil?: string | null;
  reasonCodes?: readonly string[];
}): string {
  const note = JSON.stringify({
    kind: 'mi_attention',
    decision: input.decision,
    eventId: input.communicationEventId,
    category: input.category,
    level: input.attentionLevel,
    previousState: input.previousState ?? null,
    state: input.state,
    laterUntil: input.laterUntil ?? null,
    reasons: input.reasonCodes ?? [],
  });
  return note.length <= 2000 ? note : note.slice(0, 2000);
}
