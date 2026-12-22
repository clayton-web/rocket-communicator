import { NextResponse } from 'next/server';
import { AuthConfigError } from '@/lib/auth/errors';
import { getAuthConfig } from '@/lib/auth/config';
import { isWorkspaceDomainPermitted, workspaceIdentityFromUser } from '@/lib/auth/domain-allowlist';
import { internalErrorResponse } from '@/lib/auth/http';
import { resolveSafeNextPath } from '@/lib/auth/safe-next-path';
import { createClient } from '@/lib/supabase/server';

function redirectOnSameHost(path: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { Location: path } });
}

/**
 * GET /core/auth/callback — Owner sign-in return for the `/core` website surface.
 *
 * Redirects stay relative so a reverse proxy in front of rocketlogic.ca keeps the browser
 * on that host. `/auth/callback` remains the Owner application callback.
 */
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const nextPath = resolveSafeNextPath(requestUrl.searchParams.get('next'), '/core');

  if (!code) {
    return redirectOnSameHost('/core/login?error=missing_code');
  }

  try {
    const config = getAuthConfig();
    const supabase = await createClient();
    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);

    if (exchangeError) {
      return redirectOnSameHost('/core/login?error=auth_failed');
    }

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      await supabase.auth.signOut();
      return redirectOnSameHost('/core/login?error=auth_failed');
    }

    const allowlist = isWorkspaceDomainPermitted(
      workspaceIdentityFromUser(user),
      config.ownerWorkspaceDomain,
    );

    if (!allowlist.permitted) {
      await supabase.auth.signOut();
      return redirectOnSameHost('/core/login?error=unauthorized_domain');
    }

    return redirectOnSameHost(nextPath);
  } catch (error) {
    if (error instanceof AuthConfigError) {
      return internalErrorResponse(error.message);
    }
    throw error;
  }
}
