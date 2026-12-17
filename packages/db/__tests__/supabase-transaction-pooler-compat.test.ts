import { describe, expect, it } from 'vitest';
import {
  createPrismaClient,
  withSupabaseTransactionPoolerCompat,
} from '../src/client/create-prisma-client.js';

// All URLs below are synthetic. Credentials are placeholders, never real.
const TX = 'aws-0-ca-central-1.pooler.supabase.com:6543';

describe('withSupabaseTransactionPoolerCompat', () => {
  it('adds pgbouncer=true to a transaction pooler URL without parameters', () => {
    const url = `postgresql://postgres.ref:pw@${TX}/postgres`;
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(`${url}?pgbouncer=true`);
  });

  it('accepts the postgres:// scheme', () => {
    const url = `postgres://postgres.ref:pw@${TX}/postgres`;
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(`${url}?pgbouncer=true`);
  });

  it('preserves existing connection parameters', () => {
    const url = `postgresql://postgres.ref:pw@${TX}/postgres?schema=public&connection_limit=1&sslmode=require`;
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(`${url}&pgbouncer=true`);
  });

  it('handles a trailing ? or & without producing an empty parameter', () => {
    const a = `postgresql://postgres.ref:pw@${TX}/postgres?`;
    expect(withSupabaseTransactionPoolerCompat(a)).toBe(`${a}pgbouncer=true`);
    const b = `postgresql://postgres.ref:pw@${TX}/postgres?schema=public&`;
    expect(withSupabaseTransactionPoolerCompat(b)).toBe(`${b}pgbouncer=true`);
  });

  it('matches the pooler hostname and scheme case-insensitively', () => {
    const url = 'POSTGRESQL://postgres.ref:pw@AWS-0-CA-CENTRAL-1.POOLER.SUPABASE.COM:6543/postgres';
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(`${url}?pgbouncer=true`);
  });

  it.each([
    ['lowercase true', 'pgbouncer=true'],
    ['uppercase key', 'PGBOUNCER=true'],
    ['mixed case key', 'PgBouncer=1'],
    ['false value', 'pgbouncer=false'],
    ['no value', 'pgbouncer'],
    ['percent-encoded key', '%70gbouncer=true'],
    ['later position', 'schema=public&PGBOUNCER=false'],
  ])('does not duplicate an existing pgbouncer parameter (%s)', (_label, query) => {
    const url = `postgresql://postgres.ref:pw@${TX}/postgres?${query}`;
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
  });

  it('is idempotent', () => {
    const url = `postgresql://postgres.ref:pw@${TX}/postgres?schema=public`;
    const once = withSupabaseTransactionPoolerCompat(url);
    expect(withSupabaseTransactionPoolerCompat(once)).toBe(once);
  });

  it('leaves session pooler connections (port 5432) unchanged', () => {
    const url =
      'postgresql://postgres.ref:pw@aws-0-ca-central-1.pooler.supabase.com:5432/postgres?schema=public';
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
  });

  it('leaves pooler hostnames without an explicit port unchanged', () => {
    const url = 'postgresql://postgres.ref:pw@aws-0-ca-central-1.pooler.supabase.com/postgres';
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
  });

  it('leaves direct Supabase connections unchanged', () => {
    for (const url of [
      'postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres',
      'postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:6543/postgres',
    ]) {
      expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
    }
  });

  it('leaves non-Supabase hosts on port 6543 unchanged', () => {
    for (const url of [
      'postgresql://prisma:pw@127.0.0.1:6543/prisma',
      'postgresql://prisma:pw@localhost:6543/prisma',
      'postgresql://prisma:pw@pooler.supabase.com:6543/prisma',
      'postgresql://prisma:pw@aws-0.pooler.supabase.com.example.com:6543/prisma',
      'postgresql://prisma:pw@evilpooler.supabase.com:6543/prisma',
    ]) {
      expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
    }
  });

  it('leaves non-postgres schemes unchanged', () => {
    const url = `mysql://user:pw@${TX}/db`;
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
  });

  it('leaves URLs with a fragment unchanged', () => {
    const url = `postgresql://postgres.ref:pw@${TX}/postgres#frag`;
    expect(withSupabaseTransactionPoolerCompat(url)).toBe(url);
  });

  it('preserves special characters and percent-encoding in the password', () => {
    const creds = 'p%40ss%3Aword%2F%3F%23%25x%2By%20z!$&()*+,;=';
    const url = `postgresql://postgres.ref:${creds}@${TX}/postgres?schema=public`;
    const out = withSupabaseTransactionPoolerCompat(url);
    expect(out).toBe(`${url}&pgbouncer=true`);
    expect(out.startsWith(`postgresql://postgres.ref:${creds}@`)).toBe(true);
    // The credentials and host portion is byte-identical to the input.
    expect(out.slice(0, url.indexOf('/postgres?'))).toBe(url.slice(0, url.indexOf('/postgres?')));
  });

  it.each([
    ['empty string', ''],
    ['plain text', 'not a url'],
    ['missing scheme', `postgres.ref:pw@${TX}/postgres`],
    ['prisma-style file url', 'file:./dev.db'],
    [
      'invalid port',
      `postgresql://postgres.ref:pw@aws-0-ca-central-1.pooler.supabase.com:65x3/postgres`,
    ],
  ])('returns an unparseable or unrecognized string unchanged (%s)', (_label, input) => {
    expect(() => withSupabaseTransactionPoolerCompat(input)).not.toThrow();
    expect(withSupabaseTransactionPoolerCompat(input)).toBe(input);
  });
});

describe('createPrismaClient', () => {
  it('still requires a database URL and does not echo any input in the error', () => {
    const previous = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      expect(() => createPrismaClient()).toThrow(
        'DATABASE_URL is required to create the Prisma client.',
      );
    } finally {
      if (previous !== undefined) process.env.DATABASE_URL = previous;
    }
  });

  it('constructs a client for transaction pooler, session pooler and direct URLs', async () => {
    for (const url of [
      `postgresql://postgres.ref:pw@${TX}/postgres`,
      'postgresql://postgres.ref:pw@aws-0-ca-central-1.pooler.supabase.com:5432/postgres',
      'postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres',
    ]) {
      const client = createPrismaClient(url);
      expect(client).toBeDefined();
      await client.$disconnect();
    }
  });
});
