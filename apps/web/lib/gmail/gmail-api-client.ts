import 'server-only';
import { GMAIL_INBOX_LABEL_ID } from '@aicaa/domain';
import { classifyGmailHttpError, GmailSyncError } from './sync-errors';

/**
 * Direct Gmail REST client (A5.4, extended for A7.4 send + attachment read). Uses fetch only —
 * no `googleapis` dependency. Access tokens are caller-supplied and never logged. Message bodies
 * are returned to callers for minimization/transport; this module does not persist anything.
 *
 * `users.messages.get` uses `format=full` in a single request so headers, labels, snippet,
 * and MIME structure (for text/plain excerpt + attachment metadata) arrive together without
 * a second round-trip. A5 ingest never fetches attachment bytes; A7.4 forward construction uses
 * `getAttachment` (users.messages.attachments.get) only for an already-authorized forward.
 */

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GMAIL_UPLOAD_BASE = 'https://gmail.googleapis.com/upload/gmail/v1/users/me';

/**
 * Default timeout for the outbound send request.
 *
 * The browser timeout in `lib/http/client-timeout.ts` must stay above this so a send that
 * is still within its own budget is never reported to the Owner as ambiguous.
 */
export const GMAIL_SEND_TIMEOUT_MS = 30_000;

/**
 * Default timeout for Gmail read requests (profile, history, message, attachment).
 * A hung read fails as a retryable network failure instead of waiting indefinitely.
 */
export const GMAIL_READ_TIMEOUT_MS = 15_000;

export interface GmailProfile {
  emailAddress?: string;
  messagesTotal?: number;
  threadsTotal?: number;
  /** Gmail history ids are opaque strings; never coerce to number. */
  historyId: string;
}

export interface GmailHistoryMessageRef {
  id?: string;
  threadId?: string;
  labelIds?: string[];
}

export interface GmailHistoryRecord {
  id?: string;
  messages?: GmailHistoryMessageRef[];
  messagesAdded?: Array<{ message?: GmailHistoryMessageRef }>;
  labelsAdded?: Array<{ message?: GmailHistoryMessageRef; labelIds?: string[] }>;
  labelsRemoved?: Array<{ message?: GmailHistoryMessageRef; labelIds?: string[] }>;
}

export interface GmailHistoryListResponse {
  history?: GmailHistoryRecord[];
  nextPageToken?: string;
  /** Newest history id covered by this page; keep as string. */
  historyId?: string;
}

export interface GmailMessageHeader {
  name?: string;
  value?: string;
}

export interface GmailMessagePartBody {
  attachmentId?: string;
  size?: number;
  data?: string;
}

export interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailMessageHeader[];
  body?: GmailMessagePartBody;
  parts?: GmailMessagePart[];
}

export interface GmailMessage {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailMessagePart;
}

async function gmailFetch<T>(
  accessToken: string,
  pathWithQuery: string,
  options?: { treat404As?: GmailSyncError['code']; timeoutMs?: number },
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? GMAIL_READ_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${GMAIL_API_BASE}${pathWithQuery}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch {
    throw new GmailSyncError('network_failure');
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    // Read body only for status classification — never surface it.
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    if (response.status === 404 && options?.treat404As) {
      throw new GmailSyncError(options.treat404As);
    }
    throw classifyGmailHttpError(response.status, bodyText);
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new GmailSyncError('malformed_message', 'Gmail response was not valid JSON.');
  }
}

/** users.getProfile — used for initial no-backfill cursor seeding. */
export async function getProfile(accessToken: string): Promise<GmailProfile> {
  const raw = await gmailFetch<{
    emailAddress?: string;
    messagesTotal?: number;
    threadsTotal?: number;
    historyId?: string | number;
  }>(accessToken, '/profile');

  if (raw.historyId == null || raw.historyId === '') {
    throw new GmailSyncError('malformed_message', 'Gmail profile is missing historyId.');
  }

  return {
    emailAddress: raw.emailAddress,
    messagesTotal: raw.messagesTotal,
    threadsTotal: raw.threadsTotal,
    historyId: String(raw.historyId),
  };
}

/**
 * users.history.list restricted to messageAdded + labelAdded (Inbox eligibility changes).
 * 404 → invalid_history (expired/unknown startHistoryId).
 */
export async function listHistory(input: {
  accessToken: string;
  startHistoryId: string;
  pageToken?: string;
}): Promise<GmailHistoryListResponse> {
  const params = new URLSearchParams();
  params.set('startHistoryId', input.startHistoryId);
  params.append('historyTypes', 'messageAdded');
  params.append('historyTypes', 'labelAdded');
  params.append('historyTypes', 'labelRemoved');
  if (input.pageToken) {
    params.set('pageToken', input.pageToken);
  }

  const raw = await gmailFetch<{
    history?: GmailHistoryRecord[];
    nextPageToken?: string;
    historyId?: string | number;
  }>(input.accessToken, `/history?${params.toString()}`, { treat404As: 'invalid_history' });

  return {
    history: raw.history,
    nextPageToken: raw.nextPageToken,
    historyId: raw.historyId == null ? undefined : String(raw.historyId),
  };
}

export interface GmailMessageListResponse {
  messages: Array<{ id: string; threadId?: string }>;
  nextPageToken?: string;
}

/**
 * users.messages.list for Inbox gap recovery. `labelIds` is an AND filter, so callers
 * pass one label at a time. `q` is a Gmail search such as `after:<unix seconds>`.
 * A 404 here is not an expired history cursor.
 */
export async function listMessages(input: {
  accessToken: string;
  labelIds: readonly string[];
  q?: string;
  pageToken?: string;
  maxResults?: number;
}): Promise<GmailMessageListResponse> {
  const params = new URLSearchParams();
  for (const labelId of input.labelIds) {
    params.append('labelIds', labelId);
  }
  if (input.q) {
    params.set('q', input.q);
  }
  params.set('maxResults', String(input.maxResults ?? 100));
  if (input.pageToken) {
    params.set('pageToken', input.pageToken);
  }

  const raw = await gmailFetch<{
    messages?: Array<{ id?: string; threadId?: string }>;
    nextPageToken?: string;
  }>(input.accessToken, `/messages?${params.toString()}`, { treat404As: 'unknown' });

  const messages: Array<{ id: string; threadId?: string }> = [];
  for (const message of raw.messages ?? []) {
    if (typeof message.id === 'string' && message.id.length > 0) {
      messages.push({
        id: message.id,
        threadId: typeof message.threadId === 'string' ? message.threadId : undefined,
      });
    }
  }
  return {
    messages,
    nextPageToken: raw.nextPageToken,
  };
}

/**
 * users.messages.get with format=full and a narrow fields projection.
 * One request yields metadata + body parts for excerpt extraction without attachments.get.
 * Raw response is memory-only; the sync engine normalizes immediately and discards it.
 */
export async function getMessage(input: {
  accessToken: string;
  messageId: string;
  timeoutMs?: number;
  metadataOnly?: boolean;
}): Promise<GmailMessage> {
  const params = new URLSearchParams({
    format: input.metadataOnly ? 'metadata' : 'full',
    // Narrow projection: identity, labels, snippet, dates, and MIME tree for text + attachment metadata.
    // Never request attachment bytes via users.attachments.get.
    fields:
      'id,threadId,labelIds,snippet,internalDate,payload(mimeType,filename,headers(name,value),body(size,data,attachmentId),parts(mimeType,filename,headers(name,value),body(size,data,attachmentId),parts(mimeType,filename,headers(name,value),body(size,data,attachmentId),parts(mimeType,filename,body(size,data,attachmentId)))))',
  });
  if (input.metadataOnly) {
    params.set('fields', 'id,threadId,snippet,internalDate,payload(headers(name,value))');
    for (const name of ['From', 'To', 'Subject']) params.append('metadataHeaders', name);
  }
  const raw = await gmailFetch<GmailMessage>(
    input.accessToken,
    `/messages/${encodeURIComponent(input.messageId)}?${params.toString()}`,
    { treat404As: 'malformed_message', timeoutMs: input.timeoutMs },
  );
  if (!raw.id) {
    throw new GmailSyncError('malformed_message', 'Gmail message is missing id.');
  }
  return raw;
}

function labelChangeAffectsPersist(
  labelIds: readonly string[],
  additionalLabelIds: readonly string[],
): boolean {
  if (labelIds.includes(GMAIL_INBOX_LABEL_ID)) {
    return true;
  }
  return additionalLabelIds.some((labelId) => labelIds.includes(labelId));
}

/**
 * Collect unique message ids from a history page.
 * Includes messagesAdded and label changes that can add/remove Inbox eligibility.
 * When EI supplies allow-listed labels, a later assignment of one of those labels
 * also re-fetches the message. With an empty allow-list, non-Inbox label changes
 * are ignored, matching the flag-off Inbox-only path.
 */
export function extractMessageIdsFromHistory(
  history: readonly GmailHistoryRecord[] | undefined,
  additionalLabelIds: readonly string[] = [],
): string[] {
  const ids = new Set<string>();
  if (!history) {
    return [];
  }

  for (const record of history) {
    for (const added of record.messagesAdded ?? []) {
      const id = added.message?.id;
      if (id) {
        ids.add(id);
      }
    }
    for (const labeled of record.labelsAdded ?? []) {
      const labelIds = labeled.labelIds ?? [];
      if (!labelChangeAffectsPersist(labelIds, additionalLabelIds)) {
        continue;
      }
      const id = labeled.message?.id;
      if (id) {
        ids.add(id);
      }
    }
    for (const labeled of record.labelsRemoved ?? []) {
      const labelIds = labeled.labelIds ?? [];
      if (!labelChangeAffectsPersist(labelIds, additionalLabelIds)) {
        continue;
      }
      const id = labeled.message?.id;
      if (id) {
        ids.add(id);
      }
    }
  }

  return [...ids];
}

/**
 * users.messages.attachments.get — fetch one attachment's bytes for A7.4 forward construction.
 * Returns Gmail's base64url `data` and byte `size`. Never logged; callers release the bytes after
 * MIME assembly. A 404 maps to `malformed_message` so the forward path treats it as unavailable.
 */
export async function getAttachment(input: {
  accessToken: string;
  messageId: string;
  attachmentId: string;
}): Promise<{ data: string; size: number }> {
  const raw = await gmailFetch<{ data?: string; size?: number }>(
    input.accessToken,
    `/messages/${encodeURIComponent(input.messageId)}/attachments/${encodeURIComponent(
      input.attachmentId,
    )}`,
    { treat404As: 'malformed_message' },
  );
  if (typeof raw.data !== 'string' || raw.data.length === 0) {
    throw new GmailSyncError('malformed_message', 'Gmail attachment is missing data.');
  }
  return { data: raw.data, size: typeof raw.size === 'number' ? raw.size : 0 };
}

/** Low-level send failure kinds that fetch/parse cannot classify by HTTP status. */
export type GmailSendRawFailureKind = 'network' | 'timeout' | 'parse';

export class GmailSendRawError extends Error {
  readonly kind: GmailSendRawFailureKind;
  constructor(kind: GmailSendRawFailureKind, message?: string) {
    super(message ?? `Gmail send transport failure: ${kind}`);
    this.kind = kind;
    this.name = 'GmailSendRawError';
  }
}

export interface GmailSendRawResponse {
  status: number;
  id?: string;
  threadId?: string;
}

/**
 * users.messages.send (simple JSON `{ raw }` path). Returns the raw HTTP status plus the accepted
 * message id/thread id when Google returns 2xx, so the transport layer can classify outcomes.
 *
 * - fetch rejection (connection error) → GmailSendRawError('network') — **acceptance is unknown**.
 *   Node rejects with the same non-abort `TypeError` whether the connection was refused before the
 *   request was written or reset (`UND_ERR_SOCKET`) after Gmail received the whole body, so callers
 *   must not read this kind as proof that nothing was sent.
 * - abort/timeout → GmailSendRawError('timeout') — outcome is unknown (may have been accepted).
 * - 2xx with unparseable/absent id → GmailSendRawError('parse') — outcome is unknown.
 * The response body is never logged; only status + id/threadId are surfaced.
 */
export async function sendRawMessage(input: {
  accessToken: string;
  raw: string;
  threadId?: string;
  timeoutMs?: number;
}): Promise<GmailSendRawResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? GMAIL_SEND_TIMEOUT_MS);
  const body: { raw: string; threadId?: string } = { raw: input.raw };
  if (input.threadId) {
    body.threadId = input.threadId;
  }

  let response: Response;
  try {
    response = await fetch(`${GMAIL_API_BASE}/messages/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new GmailSendRawError('timeout');
    }
    throw new GmailSendRawError('network');
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    // Drain the body without surfacing it, then return the status for classification.
    try {
      await response.text();
    } catch {
      // ignore
    }
    return { status: response.status };
  }

  let parsed: { id?: string; threadId?: string };
  try {
    parsed = (await response.json()) as { id?: string; threadId?: string };
  } catch {
    throw new GmailSendRawError('parse');
  }
  if (!parsed.id) {
    throw new GmailSendRawError('parse');
  }
  return { status: response.status, id: parsed.id, threadId: parsed.threadId };
}

export interface GmailDraft {
  id?: string;
  message?: GmailMessage;
}

export class GmailDraftNotFoundError extends Error {
  constructor() {
    super('Gmail draft was not found.');
    this.name = 'GmailDraftNotFoundError';
  }
}

async function gmailWrite<T>(input: {
  accessToken: string;
  url: string;
  method: 'POST' | 'PUT';
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
  treat404AsMissing?: boolean;
}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? GMAIL_SEND_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(input.url, {
      method: input.method,
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        Accept: 'application/json',
        ...input.headers,
      },
      body: input.body,
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch {
    throw new GmailSyncError('network_failure');
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    if (response.status === 404 && input.treat404AsMissing) {
      throw new GmailDraftNotFoundError();
    }
    throw classifyGmailHttpError(response.status, bodyText);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new GmailSyncError('malformed_message', 'Gmail response was not valid JSON.');
  }
}

function draftPayload(
  raw: string,
  threadId?: string,
): { message: { raw: string; threadId?: string } } {
  return threadId ? { message: { raw, threadId } } : { message: { raw } };
}

function multipartDraftBody(input: {
  rawMime: string;
  threadId?: string;
  boundary: string;
}): string {
  const metadata = JSON.stringify(
    input.threadId ? { message: { threadId: input.threadId } } : { message: {} },
  );
  return (
    `--${input.boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${metadata}\r\n` +
    `--${input.boundary}\r\n` +
    'Content-Type: message/rfc822\r\n\r\n' +
    `${input.rawMime}\r\n` +
    `--${input.boundary}--`
  );
}

/**
 * users.drafts.create. Simple JSON `{ message: { raw } }` below the upload threshold;
 * multipart upload of message/rfc822 above it. Never sends.
 */
export async function createDraft(input: {
  accessToken: string;
  raw: string;
  rawMime: string;
  threadId?: string;
  useUpload: boolean;
  timeoutMs?: number;
}): Promise<GmailDraft> {
  if (input.useUpload) {
    const boundary = 'rocket_draft_' + Date.now().toString(16);
    return gmailWrite<GmailDraft>({
      accessToken: input.accessToken,
      url: `${GMAIL_UPLOAD_BASE}/drafts?uploadType=multipart`,
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartDraftBody({ rawMime: input.rawMime, threadId: input.threadId, boundary }),
      timeoutMs: input.timeoutMs,
    });
  }
  return gmailWrite<GmailDraft>({
    accessToken: input.accessToken,
    url: `${GMAIL_API_BASE}/drafts`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draftPayload(input.raw, input.threadId)),
    timeoutMs: input.timeoutMs,
  });
}

/**
 * users.drafts.update. Same upload selection as create. A 404 means the draft was deleted
 * or sent outside Rocket.
 */
export async function updateDraft(input: {
  accessToken: string;
  draftId: string;
  raw: string;
  rawMime: string;
  threadId?: string;
  useUpload: boolean;
  timeoutMs?: number;
}): Promise<GmailDraft> {
  if (input.useUpload) {
    const boundary = 'rocket_draft_' + Date.now().toString(16);
    return gmailWrite<GmailDraft>({
      accessToken: input.accessToken,
      url: `${GMAIL_UPLOAD_BASE}/drafts/${encodeURIComponent(input.draftId)}?uploadType=multipart`,
      method: 'PUT',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartDraftBody({ rawMime: input.rawMime, threadId: input.threadId, boundary }),
      timeoutMs: input.timeoutMs,
      treat404AsMissing: true,
    });
  }
  return gmailWrite<GmailDraft>({
    accessToken: input.accessToken,
    url: `${GMAIL_API_BASE}/drafts/${encodeURIComponent(input.draftId)}`,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: input.draftId,
      ...draftPayload(input.raw, input.threadId),
    }),
    timeoutMs: input.timeoutMs,
    treat404AsMissing: true,
  });
}

/** users.drafts.get with format=full so saved attachment parts can be reconciled. */
export async function getDraft(input: {
  accessToken: string;
  draftId: string;
  timeoutMs?: number;
}): Promise<GmailDraft> {
  const params = new URLSearchParams({
    format: 'full',
    fields:
      'id,message(id,threadId,payload(mimeType,filename,headers(name,value),body(size,data,attachmentId),parts(mimeType,filename,headers(name,value),body(size,data,attachmentId),parts(mimeType,filename,headers(name,value),body(size,data,attachmentId),parts(mimeType,filename,body(size,data,attachmentId))))))',
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? GMAIL_READ_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(
      `${GMAIL_API_BASE}/drafts/${encodeURIComponent(input.draftId)}?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: controller.signal,
      },
    );
  } catch {
    throw new GmailSyncError('network_failure');
  } finally {
    clearTimeout(timeout);
  }
  if (response.status === 404) {
    throw new GmailDraftNotFoundError();
  }
  if (!response.ok) {
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    throw classifyGmailHttpError(response.status, bodyText);
  }
  let raw: GmailDraft;
  try {
    raw = (await response.json()) as GmailDraft;
  } catch {
    throw new GmailSyncError('malformed_message', 'Gmail response was not valid JSON.');
  }
  if (!raw.id) {
    throw new GmailSyncError('malformed_message', 'Gmail draft is missing id.');
  }
  return raw;
}

export type GmailApiClient = {
  getProfile: typeof getProfile;
  listHistory: typeof listHistory;
  listMessages?: typeof listMessages;
  getMessage: typeof getMessage;
  getAttachment: typeof getAttachment;
  sendRawMessage: typeof sendRawMessage;
  createDraft?: typeof createDraft;
  updateDraft?: typeof updateDraft;
  getDraft?: typeof getDraft;
};

export const defaultGmailApiClient: GmailApiClient = {
  getProfile,
  listHistory,
  listMessages,
  getMessage,
  getAttachment,
  sendRawMessage,
  createDraft,
  updateDraft,
  getDraft,
};

/** Primary send-as identity only; no settings modification or extra OAuth scope. */
export async function getPrimaryGmailSignature(
  accessToken: string,
  email: string,
): Promise<string> {
  const response = await gmailFetch<{ signature?: string; sendAsEmail?: string }>(
    accessToken,
    '/settings/sendAs/' + encodeURIComponent(email),
  );
  return response.signature ?? '';
}
