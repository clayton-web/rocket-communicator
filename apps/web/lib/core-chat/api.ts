/**
 * Browser calls to the Core routes, same-origin with the Owner session cookie.
 * The web client uses the `/core/api/v1/core` prefix so rocketlogic.ca can forward the
 * whole application under `/core`. Android and the public Vercel address keep calling
 * `/api/v1/core`. Ask and cancel are POST turns, history is GET conversation, previous
 * threads are GET conversations, attachments use the existing attachment routes, progress
 * is GET state, and decisions are POST reject (confirm needs the phone's owner signature).
 */
import { CORE_API_PREFIX } from '@/lib/core/website-paths';
import type { ConversationList, ConversationPage, TurnPayload } from './model';

export type ApiResult<T> =
  | { ok: true; status: number; value: T }
  | {
      ok: false;
      status: number;
      code: string | null;
      reason: 'offline' | 'signed_out' | 'not_found' | 'core_off' | 'http';
    };

type Failure = Extract<ApiResult<never>, { ok: false }>;

async function call<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init });
  } catch {
    return { ok: false, status: 0, code: null, reason: 'offline' };
  }
  if (response.ok) {
    try {
      return { ok: true, status: response.status, value: (await response.json()) as T };
    } catch {
      return { ok: false, status: response.status, code: null, reason: 'http' };
    }
  }
  let code: string | null = null;
  let message = '';
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    code = body.error?.code ?? null;
    message = body.error?.message ?? '';
  } catch {
    // Non-JSON error body.
  }
  let reason: Failure['reason'] = 'http';
  if (response.status === 401) reason = 'signed_out';
  else if (response.status === 404) reason = 'not_found';
  else if (response.status === 403 && message === 'Core is off.') reason = 'core_off';
  return { ok: false, status: response.status, code, reason };
}

function post<T>(url: string, body: unknown): Promise<ApiResult<T>> {
  return call<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function sendAsk(
  idempotencyKey: string,
  message: string,
  parentRequestId: string | null,
  attachmentIds: readonly string[] = [],
): Promise<ApiResult<TurnPayload>> {
  return post(`${CORE_API_PREFIX}/turns`, {
    idempotencyKey,
    kind: 'ask',
    message,
    ...(parentRequestId ? { parentRequestId } : {}),
    ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
  });
}

export function sendCancel(
  idempotencyKey: string,
  requestId: string,
): Promise<ApiResult<TurnPayload>> {
  return post(`${CORE_API_PREFIX}/turns`, {
    idempotencyKey,
    kind: 'cancel',
    parentRequestId: requestId,
  });
}

export function readState(requestId: string): Promise<ApiResult<TurnPayload>> {
  return call(`${CORE_API_PREFIX}/state?requestId=${encodeURIComponent(requestId)}`);
}

export function readConversation(
  requestId: string,
  cursor: string | null,
  limit = 20,
): Promise<ApiResult<ConversationPage>> {
  const params = new URLSearchParams({ requestId, limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  return call(`${CORE_API_PREFIX}/conversation?${params.toString()}`);
}

export function listConversations(): Promise<ApiResult<ConversationList>> {
  return call(`${CORE_API_PREFIX}/conversations`);
}

export async function uploadAttachment(file: File): Promise<ApiResult<{ attachmentId: string }>> {
  const body = new FormData();
  body.set('file', file, file.name);
  return call(`${CORE_API_PREFIX}/attachments`, { method: 'POST', body });
}

export function readAttachment(
  attachmentId: string,
): Promise<ApiResult<{ downloadUrl?: string | null; available?: boolean; fileName?: string }>> {
  return call(`${CORE_API_PREFIX}/attachments/${encodeURIComponent(attachmentId)}`);
}

export function rejectApproval(
  approvalId: string,
  actionHash: string,
): Promise<ApiResult<TurnPayload>> {
  return post(`${CORE_API_PREFIX}/reject`, { approvalId, actionHash });
}

export function noticeForFailure(result: Failure): import('./model').TurnNotice {
  if (result.reason === 'offline') return 'offline';
  if (result.reason === 'signed_out') return 'signed_out';
  if (result.reason === 'core_off') return 'not_configured';
  if (result.status >= 400 && result.status < 500) return 'rejected';
  return 'unexpected';
}

export function bannerForFailure(result: Failure): import('./model').ConversationBanner | null {
  if (result.reason === 'offline') return 'offline';
  if (result.reason === 'signed_out') return 'signed_out';
  if (result.reason === 'core_off') return 'core_off';
  return null;
}

export function isAlreadyTerminal(result: Failure): boolean {
  return result.status === 409 && (result.code === 'ALREADY_TERMINAL' || result.code === null);
}
