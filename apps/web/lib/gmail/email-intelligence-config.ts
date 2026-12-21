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
export const EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV = 'EMAIL_INTELLIGENCE_LABEL_ALLOWLIST' as const;

export function isEmailIntelligenceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ENABLE_EMAIL_INTELLIGENCE_ENV] === 'true';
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
