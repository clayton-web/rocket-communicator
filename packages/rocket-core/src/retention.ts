/**
 * Provisional raw conversation retention (Director ruling pt3u item 3, Dec 15, 2026).
 * Raw text is the owner's message in the queued worker turn and the step6 answer.
 * Purpose: conversational continuity, follow-ups, task recovery and authorized review.
 * Confirmed standing instructions and selectively retained reusable knowledge are not
 * conversation text and have their own governed lifecycles.
 */

export const CONVERSATION_RETENTION_DAYS = 90;

const DAY_MS = 86_400_000;

/** Requests that are still being worked keep their raw text regardless of age. */
export const CONVERSATION_ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'running',
  'awaiting_approval',
]);

/** Requests created before this instant are past the retention period. */
export function conversationRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - CONVERSATION_RETENTION_DAYS * DAY_MS);
}

/** Whether raw conversation text for one request may still be read or reused. */
export function conversationTextRetained(
  request: { readonly status: string; readonly createdAt: Date },
  held: boolean,
  now: Date,
): boolean {
  if (held) return true;
  if (CONVERSATION_ACTIVE_STATUSES.has(request.status)) return true;
  return request.createdAt.getTime() >= conversationRetentionCutoff(now).getTime();
}
