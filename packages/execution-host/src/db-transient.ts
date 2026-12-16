/**
 * Transient database-connectivity errors (Director: worker sleep/wake correction).
 *
 * Allowlist only. Anything not named here is not transient, so the worker keeps
 * today's stop-path shutdown for it. Labels are fixed tokens, never the error
 * message, so a log line cannot carry a connection string or credentials.
 */

export interface DatabaseErrorClass {
  readonly transient: boolean;
  /** Short fixed token for logs, e.g. 'P1017', 'sqlstate_57P01', 'ECONNRESET', 'other'. */
  readonly label: string;
}

/** Prisma client error codes that mean the database could not be reached or the connection was lost. */
const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);

/** PostgreSQL SQLSTATEs: connection exceptions (class 08) and server shutdown / not ready (57P01-57P03). */
const TRANSIENT_SQLSTATES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '57P01',
  '57P02',
  '57P03',
]);

const TRANSIENT_ERRNOS = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const TRANSIENT_MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/Can't reach database server/i, 'unreachable'],
  [/Server has closed the connection/i, 'server_closed'],
  [/Connection terminated/i, 'connection_terminated'],
  [/terminating connection due to administrator command/i, 'sqlstate_57P01'],
  [/the database system is (starting up|shutting down|in recovery mode)/i, 'server_not_ready'],
  [/Timed out fetching a new connection from the connection pool/i, 'P2024'],
];

interface ErrorLike {
  readonly name?: unknown;
  readonly code?: unknown;
  readonly errorCode?: unknown;
  readonly message?: unknown;
  readonly cause?: unknown;
  readonly meta?: unknown;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function classifyOne(error: ErrorLike): DatabaseErrorClass | null {
  const code = text(error.code) || text(error.errorCode);
  if (TRANSIENT_PRISMA_CODES.has(code)) return { transient: true, label: code };
  if (TRANSIENT_ERRNOS.has(code)) return { transient: true, label: code };
  if (TRANSIENT_SQLSTATES.has(code)) return { transient: true, label: 'sqlstate_' + code };
  const meta = error.meta;
  if (meta && typeof meta === 'object') {
    const metaCode = text((meta as { code?: unknown }).code);
    if (TRANSIENT_SQLSTATES.has(metaCode))
      return { transient: true, label: 'sqlstate_' + metaCode };
  }
  const message = text(error.message);
  // Raw-query failures (P2010) carry the SQLSTATE in the message: Code: `57P01`.
  const embedded = /Code: `([0-9A-Z]{5})`/.exec(message);
  if (embedded && TRANSIENT_SQLSTATES.has(embedded[1] ?? '')) {
    return { transient: true, label: 'sqlstate_' + embedded[1] };
  }
  for (const [pattern, label] of TRANSIENT_MESSAGES) {
    if (pattern.test(message)) return { transient: true, label };
  }
  return null;
}

/** Classify an error, following `cause` links (bounded). */
export function classifyDatabaseError(error: unknown): DatabaseErrorClass {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const hit = classifyOne(current as ErrorLike);
    if (hit) return hit;
    current = (current as ErrorLike).cause;
  }
  const own = error && typeof error === 'object' ? (error as ErrorLike) : null;
  const code = own ? text(own.code) || text(own.errorCode) : '';
  const label = /^[A-Za-z0-9_]{1,16}$/.test(code)
    ? code
    : error instanceof Error && /^[A-Za-z]{1,40}Error$/.test(error.name)
      ? error.name
      : 'other';
  return { transient: false, label };
}
