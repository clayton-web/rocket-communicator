// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleSupabaseUser } from './fixtures/supabase-user';
import { isOwnerUserPermitted, ownerUserPinFromEnv } from '@/lib/auth/owner-user-pin';

const OWNER_ID = '11111111-2222-3333-4444-555555555555';
const COLLEAGUE_ID = '99999999-8888-7777-6666-555555555555';

let currentUser = createGoogleSupabaseUser({ id: OWNER_ID, email: 'owner@example.com' });

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: currentUser }, error: null }) },
  }),
}));
vi.mock('@/lib/auth/owner-credential', () => ({
  extractOwnerCredential: async () => ({ kind: 'cookie' }),
}));

describe('owner user pin (pure)', () => {
  it('admits only the configured user id', () => {
    const pin = { ownerUserId: OWNER_ID, production: true };
    expect(isOwnerUserPermitted(OWNER_ID, pin)).toEqual({ permitted: true });
    expect(isOwnerUserPermitted(COLLEAGUE_ID, pin)).toEqual({
      permitted: false,
      reason: 'owner_user_mismatch',
    });
    expect(isOwnerUserPermitted(undefined, pin).permitted).toBe(false);
  });

  it('fails closed in Production when OWNER_USER_ID is unset or blank', () => {
    for (const value of [undefined, '', '   ']) {
      const pin = ownerUserPinFromEnv({ OWNER_USER_ID: value, VERCEL_ENV: 'production' });
      expect(isOwnerUserPermitted(OWNER_ID, pin)).toEqual({
        permitted: false,
        reason: 'owner_user_unconfigured',
      });
    }
  });

  it('keeps the domain-only rule outside Production when unset', () => {
    for (const env of [undefined, 'preview', 'development']) {
      const pin = ownerUserPinFromEnv({ VERCEL_ENV: env });
      expect(isOwnerUserPermitted(COLLEAGUE_ID, pin)).toEqual({ permitted: true });
    }
  });
});

describe('requireOwnerSession with the pin', () => {
  const saved = { id: process.env.OWNER_USER_ID, env: process.env.VERCEL_ENV };
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    if (saved.id === undefined) delete process.env.OWNER_USER_ID;
    else process.env.OWNER_USER_ID = saved.id;
    if (saved.env === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = saved.env;
  });

  async function resolve() {
    const { requireOwnerSession } = await import('@/lib/auth/require-owner');
    return requireOwnerSession();
  }

  it('admits the pinned owner and refuses a same-domain colleague', async () => {
    process.env.OWNER_USER_ID = OWNER_ID;
    process.env.VERCEL_ENV = 'production';
    currentUser = createGoogleSupabaseUser({ id: OWNER_ID, email: 'owner@example.com' });
    const owner = await resolve();
    expect(owner?.ownerId).toBe(OWNER_ID);

    vi.resetModules();
    currentUser = createGoogleSupabaseUser({ id: COLLEAGUE_ID, email: 'colleague@example.com' });
    expect(await resolve()).toBeNull();
  });

  it('refuses everyone in Production when the pin is missing', async () => {
    delete process.env.OWNER_USER_ID;
    process.env.VERCEL_ENV = 'production';
    currentUser = createGoogleSupabaseUser({ id: OWNER_ID, email: 'owner@example.com' });
    expect(await resolve()).toBeNull();
  });

  it('keeps the current domain rule when unpinned outside Production', async () => {
    delete process.env.OWNER_USER_ID;
    delete process.env.VERCEL_ENV;
    currentUser = createGoogleSupabaseUser({ id: COLLEAGUE_ID, email: 'colleague@example.com' });
    expect((await resolve())?.ownerId).toBe(COLLEAGUE_ID);
  });
});
