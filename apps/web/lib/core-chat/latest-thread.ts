/**
 * Which thread /core opens: the one this browser remembers, or the owner's latest thread as
 * read on the server (latest-thread proposal, Option A). Pure, so the rules are testable.
 */

export interface ServerLatestThread {
  /** False when the server could not read it (Core off, database unavailable). */
  known: boolean;
  requestId: string | null;
}

export const SERVER_LATEST_UNKNOWN: ServerLatestThread = { known: false, requestId: null };

/**
 * On open:
 * 1. "New conversation" chosen in this tab and nothing sent since: stay empty.
 * 2. The owner picked a previous conversation in this tab: reopen that thread.
 * 3. Server unknown: open the remembered thread, as before.
 * 4. No remembered thread: open the server's latest (or empty if the owner has none).
 * 5. Remembered thread is the server's latest: open it.
 * 6. They differ: open the server's latest, the thread the owner used last on any device.
 */
export function chooseThreadOnOpen(input: {
  localId: string | null;
  server: ServerLatestThread;
  newConversationPending: boolean;
  chosenPreviousId?: string | null;
}): string | null {
  if (input.newConversationPending) return null;
  if (input.chosenPreviousId) return input.chosenPreviousId;
  if (!input.server.known) return input.localId;
  return input.server.requestId;
}

/**
 * When the tab comes back (after the server re-read the latest thread): switch only if the
 * server knows a latest thread and it is not the one already open. An unknown or empty
 * server answer never closes the open thread. A previous conversation the owner picked in
 * this tab stays open.
 */
export function threadOnReturn(input: {
  openId: string | null;
  server: ServerLatestThread;
  newConversationPending: boolean;
  chosenPreviousId?: string | null;
}): string | null {
  if (input.newConversationPending || input.chosenPreviousId) {
    return input.openId;
  }
  if (!input.server.known || !input.server.requestId) {
    return input.openId;
  }
  return input.server.requestId;
}
