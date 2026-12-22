import 'server-only';
import { jsonErrorResponse } from '@/lib/auth/http';

/**
 * Messages Intelligence release gate.
 *
 * Independent of D181 manual Review and of Email Intelligence. Exact string `"true"` only.
 * Absent, empty, or any other value leaves automatic Messages intake off.
 * Production must leave this unset.
 */

export const ENABLE_MESSAGES_INTELLIGENCE_ENV = 'ENABLE_MESSAGES_INTELLIGENCE' as const;

export function isMessagesIntelligenceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ENABLE_MESSAGES_INTELLIGENCE_ENV] === 'true';
}

/**
 * Privacy-safe 404 for an unreleased Messages Intelligence surface.
 * Same envelope as the Email Intelligence gate: the message does not name the flag.
 */
export function messagesIntelligenceUnavailableResponse() {
  const response = jsonErrorResponse('NOT_FOUND', 'This application surface is unavailable.', 404);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
