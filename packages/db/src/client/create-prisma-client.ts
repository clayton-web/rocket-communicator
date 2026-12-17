import { Prisma, PrismaClient } from '../generated/client/index.js';

export { PrismaClient, Prisma };

const SUPABASE_POOLER_SUFFIX = '.pooler.supabase.com';
const SUPABASE_TRANSACTION_POOLER_PORT = '6543';

/**
 * Return a Prisma-compatible connection URL for recognized Supabase
 * transaction pooler endpoints.
 *
 * Supabase's shared pooler in transaction mode (host `*.pooler.supabase.com`,
 * port 6543) does not support named prepared statements, which Prisma uses by
 * default. Prisma's `pgbouncer=true` parameter puts the query engine in
 * PgBouncer compatibility mode, which disables the prepared statement cache.
 *
 * The parameter is appended only when ALL of the following hold:
 * - the scheme is `postgres:` or `postgresql:`;
 * - the hostname ends with `.pooler.supabase.com` (case-insensitive);
 * - the port is exactly `6543`;
 * - no `pgbouncer` query parameter (any letter case, any value) is present.
 *
 * Every other input is returned byte-for-byte unchanged, including direct
 * connections, session pooler connections (port 5432), non-Supabase hosts and
 * strings that cannot be parsed. The input is never logged, and this function
 * never throws, so no connection string or credential can leak through it.
 * Existing parameters and percent-encoding are preserved because the original
 * string is only extended, never re-serialized.
 */
export function withSupabaseTransactionPoolerCompat(databaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    return databaseUrl;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    return databaseUrl;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname.endsWith(SUPABASE_POOLER_SUFFIX) ||
    hostname.length === SUPABASE_POOLER_SUFFIX.length
  ) {
    return databaseUrl;
  }

  if (parsed.port !== SUPABASE_TRANSACTION_POOLER_PORT) {
    return databaseUrl;
  }

  // Inspect the raw query so percent-encoded or oddly cased keys are detected
  // the same way, and so the original encoding is never rewritten.
  const queryStart = databaseUrl.indexOf('?');
  if (queryStart !== -1) {
    const hashStart = databaseUrl.indexOf('#', queryStart);
    const rawQuery = databaseUrl.slice(queryStart + 1, hashStart === -1 ? undefined : hashStart);
    for (const pair of rawQuery.split(/[&;]/)) {
      if (pair === '') continue;
      const rawKey = pair.split('=', 1)[0] ?? '';
      let key = rawKey;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      } catch {
        // Keep the raw key if it is not valid percent-encoding.
      }
      if (key.toLowerCase() === 'pgbouncer') {
        return databaseUrl;
      }
    }
    if (databaseUrl.includes('#')) {
      // A fragment is not expected in a database URL; leave it untouched
      // rather than risk placing the parameter after the fragment.
      return databaseUrl;
    }
    const separator = rawQuery === '' || /[&;]$/.test(rawQuery) ? '' : '&';
    return `${databaseUrl}${separator}pgbouncer=true`;
  }

  if (databaseUrl.includes('#')) {
    return databaseUrl;
  }
  return `${databaseUrl}?pgbouncer=true`;
}

/**
 * Create a Prisma client for server-side use with DATABASE_URL.
 * Authorization is application-enforced (D006); this is not an RLS substitute.
 *
 * Recognized Supabase transaction pooler URLs receive `pgbouncer=true`
 * automatically; all other URLs are passed through unchanged.
 */
export function createPrismaClient(databaseUrl = process.env.DATABASE_URL): PrismaClient {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to create the Prisma client.');
  }
  return new PrismaClient({
    datasources: {
      db: { url: withSupabaseTransactionPoolerCompat(databaseUrl) },
    },
  });
}

export type DbClient = PrismaClient;
export type DbTransaction = Prisma.TransactionClient;
