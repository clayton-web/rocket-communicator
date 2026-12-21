import 'server-only';
import {
  INBOX_ONLY_GMAIL_PERSIST_POLICY,
  parseEmailIntelligenceLabelAllowlist,
  type GmailPersistPolicy,
} from '@aicaa/domain';
import { jsonErrorResponse } from '@/lib/auth/http';

/**
 * Email Intelligence release gate.
 *
 * Independent of A5 sync and of ENABLE_GMAIL_REVIEW. Exact string `"true"` only.
 * Absent, empty, or any other value leaves EI off, which keeps D068 Inbox-only ingest.
 * Production must leave this unset. This module does not call Gmail and does not
 * enable live retrieval from additional labels.
 */

export const ENABLE_EMAIL_INTELLIGENCE_ENV = 'ENABLE_EMAIL_INTELLIGENCE' as const;
export const ENABLE_EMAIL_INTELLIGENCE_SEND_ENV = 'ENABLE_EMAIL_INTELLIGENCE_SEND' as const;
export const EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV = 'EMAIL_INTELLIGENCE_LABEL_ALLOWLIST' as const;
export const EMAIL_INTELLIGENCE_ACCOUNTING_RECIPIENT_ENV =
  'EMAIL_INTELLIGENCE_ACCOUNTING_RECIPIENT' as const;

export function isEmailIntelligenceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ENABLE_EMAIL_INTELLIGENCE_ENV] === 'true';
}

/**
 * Live EI reply and forward sends. Independent of review, history, attachments,
 * attention decisions, and draft preparation. Exact string `"true"` only.
 */
export function isEmailIntelligenceSendEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEmailIntelligenceEnabled(env) && env[ENABLE_EMAIL_INTELLIGENCE_SEND_ENV] === 'true';
}

export function emailIntelligenceSendDisabledResponse() {
  const response = jsonErrorResponse('FORBIDDEN', 'Email sending is turned off.', 403);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/**
 * Persist policy for A5 history pages.
 * EI off, or EI on with an empty allow-list: Inbox-only.
 * EI on with configured labels: Inbox plus those labels.
 */
export function resolveGmailPersistPolicy(
  env: NodeJS.ProcessEnv = process.env,
): GmailPersistPolicy {
  if (!isEmailIntelligenceEnabled(env)) {
    return INBOX_ONLY_GMAIL_PERSIST_POLICY;
  }
  return {
    additionalLabelIds: parseEmailIntelligenceLabelAllowlist(
      env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV],
    ),
  };
}

/**
 * Privacy-safe 404 for an unreleased Email Intelligence surface.
 * Same envelope as the S7 gate: the message does not name the flag or any Gmail item.
 */
export function emailIntelligenceUnavailableResponse() {
  const response = jsonErrorResponse('NOT_FOUND', 'This application surface is unavailable.', 404);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/**
 * Optional configured accounting recipient for invoice-forward review.
 * Returns null when unset or invalid. Never invents an address.
 */
export function resolveEmailIntelligenceAccountingRecipient(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!isEmailIntelligenceEnabled(env)) {
    return null;
  }
  const raw = env[EMAIL_INTELLIGENCE_ACCOUNTING_RECIPIENT_ENV];
  if (typeof raw !== 'string') {
    return null;
  }
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 320 || !email.includes('@') || /\s/.test(email)) {
    return null;
  }
  return email;
}
