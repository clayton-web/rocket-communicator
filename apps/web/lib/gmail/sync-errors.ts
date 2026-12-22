import 'server-only';

/**
 * Safe Gmail sync failure categories. Messages never include tokens, mailbox addresses,
 * message content, or raw Google response bodies.
 */
export type GmailSyncErrorCode =
  | 'needs_reauth'
  | 'rate_limited'
  | 'google_unavailable'
  | 'network_failure'
  | 'invalid_history'
  | 'malformed_message'
  | 'database_failure'
  | 'persistence_validation'
  | 'transaction_failure'
  | 'lock_conflict'
  | 'configuration_error'
  | 'unknown';

const DEFAULT_RETRYABLE: Record<GmailSyncErrorCode, boolean> = {
  needs_reauth: false,
  rate_limited: true,
  google_unavailable: true,
  network_failure: true,
  invalid_history: false,
  malformed_message: false,
  database_failure: true,
  persistence_validation: true,
  transaction_failure: true,
  lock_conflict: true,
  configuration_error: false,
  unknown: false,
};

const SAFE_MESSAGES: Record<GmailSyncErrorCode, string> = {
  needs_reauth: 'Gmail authorization is no longer valid.',
  rate_limited: 'Gmail rate limit exceeded.',
  google_unavailable: 'Gmail is temporarily unavailable.',
  network_failure: 'Network failure talking to Gmail.',
  invalid_history: 'Gmail history cursor is invalid.',
  malformed_message: 'Gmail message payload was malformed.',
  database_failure: 'Gmail sync persistence failed.',
  persistence_validation: 'Gmail sync persistence was refused.',
  transaction_failure: 'Gmail sync transaction failed.',
  lock_conflict: 'A Gmail sync is already in progress.',
  configuration_error: 'Gmail is not configured.',
  unknown: 'Gmail sync failed.',
};

/** D075/D076 cursor compare-and-set and other persistence state refusals. */
const PERSISTENCE_VALIDATION_CODES = new Set(['VALIDATION', 'OPTIMISTIC_CONCURRENCY']);

/** Application-level transaction wrapper failure. Distinct from Prisma P####. */
const PERSISTENCE_TRANSACTION_CODES = new Set(['TRANSACTION_FAILED']);

/** Residual PersistenceError codes that remain a database-class failure. */
const PERSISTENCE_DATABASE_RESIDUAL_CODES = new Set([
  'NOT_FOUND',
  'ORGANIZATION_MISMATCH',
  'UNIQUE_VIOLATION',
]);

const PRISMA_KNOWN_REQUEST_CODE = /^P\d{4}$/;

/**
 * Map persistence/Prisma failures onto distinct, non-sensitive Gmail sync codes.
 *
 * Never copies exception messages, SQL, connection strings, Prisma meta, or
 * Gmail content into the returned error. Callers persist only `error.code`.
 */
export function classifyGmailPersistenceFailure(error: unknown): GmailSyncError | null {
  if (error === null || typeof error !== 'object' || !('code' in error)) {
    return null;
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string') {
    return null;
  }
  if (PERSISTENCE_VALIDATION_CODES.has(code)) {
    return new GmailSyncError('persistence_validation');
  }
  if (PERSISTENCE_TRANSACTION_CODES.has(code)) {
    return new GmailSyncError('transaction_failure');
  }
  if (PERSISTENCE_DATABASE_RESIDUAL_CODES.has(code) || PRISMA_KNOWN_REQUEST_CODE.test(code)) {
    return new GmailSyncError('database_failure');
  }
  return null;
}

/** Privacy-safe HTTP diagnostics. Never include raw Google bodies or messages. */
export interface GmailSyncErrorDiagnostics {
  httpStatus?: number;
  googleReason?: string;
}

const GMAIL_RATE_LIMIT_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'dailyLimitExceeded',
  'quotaExceeded',
  'sharingRateLimitExceeded',
]);

/** Short alphanumeric Google reason/status codes that are safe to log. */
const GMAIL_GOOGLE_REASON_ALLOWLIST = new Set([
  ...GMAIL_RATE_LIMIT_REASONS,
  'insufficientPermissions',
  'authError',
  'forbidden',
  'RESOURCE_EXHAUSTED',
]);

const SAFE_GOOGLE_REASON = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export function sanitizeGmailHttpStatus(status: unknown): number | undefined {
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) {
    return undefined;
  }
  return status;
}

export function sanitizeGmailGoogleReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string' || !SAFE_GOOGLE_REASON.test(reason)) {
    return undefined;
  }
  return GMAIL_GOOGLE_REASON_ALLOWLIST.has(reason) ? reason : undefined;
}

export class GmailSyncError extends Error {
  readonly code: GmailSyncErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly googleReason?: string;

  constructor(
    code: GmailSyncErrorCode,
    message?: string,
    retryable?: boolean,
    diagnostics?: GmailSyncErrorDiagnostics,
  ) {
    super(message ?? SAFE_MESSAGES[code]);
    this.code = code;
    this.retryable = retryable ?? DEFAULT_RETRYABLE[code];
    this.name = 'GmailSyncError';
    const httpStatus = sanitizeGmailHttpStatus(diagnostics?.httpStatus);
    if (httpStatus !== undefined) {
      this.httpStatus = httpStatus;
    }
    const googleReason = sanitizeGmailGoogleReason(diagnostics?.googleReason);
    if (googleReason !== undefined) {
      this.googleReason = googleReason;
    }
  }
}

interface ParsedGmailErrorBody {
  reasons: string[];
  status?: string;
}

/**
 * Parse a Gmail REST error body privately. Never returns Google `message` text.
 */
function parseGmailErrorBody(bodyText?: string): ParsedGmailErrorBody {
  if (!bodyText) {
    return { reasons: [] };
  }
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { status?: unknown; errors?: unknown };
    };
    const error = parsed?.error;
    if (!error || typeof error !== 'object') {
      return { reasons: [] };
    }
    const reasons: string[] = [];
    if (Array.isArray(error.errors)) {
      for (const entry of error.errors) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const reason = (entry as { reason?: unknown }).reason;
        if (typeof reason === 'string' && reason.length > 0) {
          reasons.push(reason);
        }
      }
    }
    return {
      reasons,
      status: typeof error.status === 'string' ? error.status : undefined,
    };
  } catch {
    return { reasons: [] };
  }
}

function pickSafeGoogleReason(parsed: ParsedGmailErrorBody): string | undefined {
  for (const reason of parsed.reasons) {
    const safe = sanitizeGmailGoogleReason(reason);
    if (safe) {
      return safe;
    }
  }
  return sanitizeGmailGoogleReason(parsed.status);
}

function isGmailRateLimitBody(parsed: ParsedGmailErrorBody): boolean {
  if (parsed.status === 'RESOURCE_EXHAUSTED') {
    return true;
  }
  return parsed.reasons.some((reason) => GMAIL_RATE_LIMIT_REASONS.has(reason));
}

function classifiedHttpError(
  code: GmailSyncErrorCode,
  status: number,
  googleReason?: string,
): GmailSyncError {
  return new GmailSyncError(code, undefined, undefined, {
    httpStatus: status,
    googleReason,
  });
}

/**
 * Classify an HTTP status from Gmail REST. Never embeds `bodyText` in the error message.
 * Callers may inspect bodyText privately (e.g. invalid_grant) before calling this helper.
 *
 * Gmail returns HTTP 403 (not only 429) for quota/rate limits. Those stay retryable
 * `rate_limited` and must not flip the account to `needs_reauth`.
 */
export function classifyGmailHttpError(status: number, bodyText?: string): GmailSyncError {
  const parsed = parseGmailErrorBody(bodyText);
  const googleReason = pickSafeGoogleReason(parsed);

  if (status === 401) {
    return classifiedHttpError('needs_reauth', status, googleReason);
  }
  if (status === 403) {
    if (isGmailRateLimitBody(parsed)) {
      return classifiedHttpError('rate_limited', status, googleReason);
    }
    return classifiedHttpError('needs_reauth', status, googleReason);
  }
  if (status === 404) {
    return classifiedHttpError('invalid_history', status, googleReason);
  }
  if (status === 429) {
    return classifiedHttpError('rate_limited', status, googleReason);
  }
  if (status >= 500 && status <= 599) {
    return classifiedHttpError('google_unavailable', status, googleReason);
  }
  return classifiedHttpError('unknown', status, googleReason);
}

export function isGmailSyncError(error: unknown): error is GmailSyncError {
  return error instanceof GmailSyncError;
}
