import { getRequestId } from '@/lib/observability';
import {
  sanitizeGmailGoogleReason,
  sanitizeGmailHttpStatus,
  type GmailSyncErrorCode,
} from './sync-errors';

export const GMAIL_SYNC_FAILURE_EVENT = 'gmail_sync_failure' as const;

export type GmailSyncFailureStage =
  | 'load_account'
  | 'acquire_lock'
  | 'create_run'
  | 'load_credential'
  | 'refresh_token'
  | 'list_history'
  | 'get_message'
  | 'persist_history_page'
  | 'gap_recovery'
  | 'finish_run'
  | 'unknown';

export interface GmailSyncFailureLogPayload {
  event: typeof GMAIL_SYNC_FAILURE_EVENT;
  timestamp: string;
  requestId?: string;
  trigger?: string;
  stage: GmailSyncFailureStage;
  syncErrorCode: GmailSyncErrorCode;
  retryable: boolean;
  errorClass?: string;
  errorCode?: string;
  prismaTransactionErrorKind?:
    'timeout' | 'max_wait' | 'already_committed' | 'already_rolled_back' | 'not_found' | 'other';
  prismaTransactionDurationMs?: number;
  httpStatus?: number;
  googleReason?: string;
}

const PRISMA_CODE = /^P\d{4}$/;
const PERSISTENCE_CODES = new Set([
  'NOT_FOUND',
  'ORGANIZATION_MISMATCH',
  'OPTIMISTIC_CONCURRENCY',
  'UNIQUE_VIOLATION',
  'VALIDATION',
  'TRANSACTION_FAILED',
]);

const P2028_MAX_WAIT_SIGNATURE = 'Unable to start a transaction in the given time.';
const P2028_EXPIRED_OPERATION_SIGNATURE = 'cannot be executed on an expired transaction';
const P2028_EXPIRED_TIMEOUT_REPORT_SIGNATURE = 'The timeout for this transaction was';
const P2028_EXPIRED_ELAPSED_REPORT_SIGNATURE = 'ms passed since the start of the transaction';
const P2028_COMMITTED_SIGNATURE = 'cannot be executed on a committed transaction';
const P2028_ROLLED_BACK_SIGNATURE = 'cannot be executed on a transaction that was rolled back';
const P2028_NOT_FOUND_SIGNATURE =
  "Transaction not found. Transaction ID is invalid, refers to an old closed transaction Prisma doesn't have information about anymore";

function safeReadString(value: unknown, key: string): string | undefined {
  try {
    if (value === null || value === undefined) {
      return undefined;
    }
    if (typeof value !== 'object' && typeof value !== 'function') {
      return undefined;
    }
    const candidate = Reflect.get(value, key);
    return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeErrorCode(error: unknown): string | undefined {
  const code = safeReadString(error, 'code') ?? safeReadString(error, 'errorCode');
  if (!code) {
    return undefined;
  }
  if (PRISMA_CODE.test(code) || PERSISTENCE_CODES.has(code)) {
    return code;
  }
  return undefined;
}

function readHttpStatus(error: unknown): number | undefined {
  try {
    if (error === null || error === undefined) {
      return undefined;
    }
    if (typeof error !== 'object' && typeof error !== 'function') {
      return undefined;
    }
    return sanitizeGmailHttpStatus(Reflect.get(error, 'httpStatus'));
  } catch {
    return undefined;
  }
}

function readGoogleReason(error: unknown): string | undefined {
  try {
    if (error === null || error === undefined) {
      return undefined;
    }
    if (typeof error !== 'object' && typeof error !== 'function') {
      return undefined;
    }
    return sanitizeGmailGoogleReason(Reflect.get(error, 'googleReason'));
  } catch {
    return undefined;
  }
}

function readDurationMs(error: unknown): number | undefined {
  try {
    if (error === null || error === undefined) {
      return undefined;
    }
    if (typeof error !== 'object' && typeof error !== 'function') {
      return undefined;
    }
    const value = Reflect.get(error, 'prismaTransactionDurationMs');
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return undefined;
    }
    return Math.round(value);
  } catch {
    return undefined;
  }
}

function classifyP2028Kind(
  message: string | undefined,
): GmailSyncFailureLogPayload['prismaTransactionErrorKind'] {
  if (!message) {
    return 'other';
  }
  if (
    message.includes(P2028_EXPIRED_OPERATION_SIGNATURE) &&
    message.includes(P2028_EXPIRED_TIMEOUT_REPORT_SIGNATURE) &&
    message.includes(P2028_EXPIRED_ELAPSED_REPORT_SIGNATURE)
  ) {
    return 'timeout';
  }
  if (message.includes(P2028_MAX_WAIT_SIGNATURE)) {
    return 'max_wait';
  }
  if (message.includes(P2028_COMMITTED_SIGNATURE)) {
    return 'already_committed';
  }
  if (message.includes(P2028_ROLLED_BACK_SIGNATURE)) {
    return 'already_rolled_back';
  }
  if (message.includes(P2028_NOT_FOUND_SIGNATURE)) {
    return 'not_found';
  }
  return 'other';
}

/**
 * Always-on, privacy-safe Gmail sync failure diagnostic.
 * Never copies exception messages, SQL, tokens, mailbox addresses, or message content.
 */
export function buildGmailSyncFailureLogPayload(
  error: unknown,
  context: {
    requestId?: string;
    trigger?: string;
    stage: GmailSyncFailureStage;
    syncErrorCode: GmailSyncErrorCode;
    retryable: boolean;
  },
): GmailSyncFailureLogPayload {
  const errorClass = safeReadString(error, 'name');
  const errorCode = sanitizeErrorCode(error);
  const payload: GmailSyncFailureLogPayload = {
    event: GMAIL_SYNC_FAILURE_EVENT,
    timestamp: new Date().toISOString(),
    requestId: context.requestId ?? getRequestId(),
    trigger: context.trigger,
    stage: context.stage,
    syncErrorCode: context.syncErrorCode,
    retryable: context.retryable,
    errorClass,
    errorCode,
  };

  if (errorCode === 'P2028') {
    payload.prismaTransactionErrorKind = classifyP2028Kind(safeReadString(error, 'message'));
  }
  const durationMs = readDurationMs(error);
  if (durationMs !== undefined) {
    payload.prismaTransactionDurationMs = durationMs;
  }
  const httpStatus = readHttpStatus(error);
  if (httpStatus !== undefined) {
    payload.httpStatus = httpStatus;
  }
  const googleReason = readGoogleReason(error);
  if (googleReason !== undefined) {
    payload.googleReason = googleReason;
  }
  return payload;
}

export function logGmailSyncFailure(
  error: unknown,
  context: {
    requestId?: string;
    trigger?: string;
    stage: GmailSyncFailureStage;
    syncErrorCode: GmailSyncErrorCode;
    retryable: boolean;
  },
): GmailSyncFailureLogPayload | undefined {
  try {
    const payload = buildGmailSyncFailureLogPayload(error, context);
    console.error(JSON.stringify(payload));
    return payload;
  } catch {
    return undefined;
  }
}
