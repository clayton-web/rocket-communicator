// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedCorePublicOrigin, resolveCoreBrowserOrigin } from '@/lib/auth/core-public-origin';
import { CORE_API_PREFIX, coreLoginHref } from '@/lib/core/website-paths';

const webRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Rocket Core website path integration', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it('keeps browser Core traffic under /core so the marketing /_next tree is unused', () => {
    const config = readFileSync(path.join(webRoot, 'next.config.mjs'), 'utf8');
    expect(config).toContain("assetPrefix: '/core'");
    expect(config).toContain("source: '/core/_next/:path*'");
    expect(config).toContain("destination: '/_next/:path*'");
    expect(config).toContain("source: '/core/api/v1/core/:path*'");
    expect(config).toContain("destination: '/api/v1/core/:path*'");
    expect(CORE_API_PREFIX).toBe('/core/api/v1/core');
    expect(coreLoginHref()).toBe('/core/login?next=%2Fcore');
  });

  it('allows the configured app URL, local development, and rocketlogic.ca only', () => {
    const appUrl = 'https://rocket-communicator-web.vercel.app';
    expect(isAllowedCorePublicOrigin(appUrl, appUrl)).toBe(true);
    expect(isAllowedCorePublicOrigin('https://www.rocketlogic.ca', appUrl)).toBe(true);
    expect(isAllowedCorePublicOrigin('https://rocketlogic.ca', appUrl)).toBe(true);
    expect(isAllowedCorePublicOrigin('http://localhost:3000', appUrl)).toBe(true);
    expect(isAllowedCorePublicOrigin('https://evil.example', appUrl)).toBe(false);
    expect(isAllowedCorePublicOrigin('http://www.rocketlogic.ca', appUrl)).toBe(false);
    expect(resolveCoreBrowserOrigin(appUrl, 'https://www.rocketlogic.ca')).toBe(
      'https://www.rocketlogic.ca',
    );
    expect(resolveCoreBrowserOrigin(appUrl, 'https://evil.example')).toBe(appUrl);
  });

  it('sends a missing Core callback code back to /core/login on the same host', async () => {
    const { GET } = await import('@/app/core/auth/callback/route');
    const response = await GET(new Request('http://localhost:3000/core/auth/callback'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/core/login?error=missing_code');
  });

  it('keeps the existing Owner callback on /login', async () => {
    const { GET } = await import('@/app/auth/callback/route');
    const response = await GET(new Request('http://localhost:3000/auth/callback'));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/login');
  });

  it('signs the Core session out under /core', async () => {
    vi.doMock('@/lib/supabase/server', () => ({
      createClient: async () => ({ auth: { signOut: vi.fn(async () => ({ error: null })) } }),
    }));
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    process.env.OWNER_WORKSPACE_DOMAIN = 'example.com';
    process.env.OWNER_ORGANIZATION_ID = 'org_test_123';

    const { POST } = await import('@/app/core/auth/sign-out/route');
    const response = await POST(
      new Request('http://localhost:3000/core/auth/sign-out', { method: 'POST' }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/core/login?signed_out=1');
  });
});
