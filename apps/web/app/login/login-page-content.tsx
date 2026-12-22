'use client';

import { useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { getPublicAuthConfig } from '@/lib/auth/config';
import { resolveCoreBrowserOrigin } from '@/lib/auth/core-public-origin';
import { resolveSafeNextPath } from '@/lib/auth/safe-next-path';

const ERROR_MESSAGES: Record<string, string> = {
  unauthorized_domain:
    'This Google account is not authorized for this application workspace domain.',
  auth_failed: 'Sign-in failed. Please try again.',
  missing_code: 'Sign-in was interrupted. Please try again.',
};

interface LoginPageContentProps {
  workspaceDomainHint: string;
  callbackPath?: string;
  defaultNextPath?: string;
  useCorePublicOrigin?: boolean;
}

export function LoginPageContent({
  workspaceDomainHint,
  callbackPath = '/auth/callback',
  defaultNextPath = '/',
  useCorePublicOrigin = false,
}: LoginPageContentProps) {
  const searchParams = useSearchParams();
  const errorCode = searchParams.get('error');
  const errorMessage = errorCode ? ERROR_MESSAGES[errorCode] : null;
  const nextPath = resolveSafeNextPath(searchParams.get('next'), defaultNextPath);

  const redirectTo = useMemo(() => {
    const { appUrl } = getPublicAuthConfig();
    const origin = useCorePublicOrigin
      ? resolveCoreBrowserOrigin(
          appUrl,
          typeof window === 'undefined' ? undefined : window.location.origin,
        )
      : appUrl;
    const callback = new URL(callbackPath, `${origin}/`);
    if (nextPath !== defaultNextPath) {
      callback.searchParams.set('next', nextPath);
    }
    return callback.toString();
  }, [callbackPath, defaultNextPath, nextPath, useCorePublicOrigin]);

  async function signInWithGoogle() {
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        // Account-selection UX only; Workspace enforcement uses verified identity_data.hd.
        queryParams: {
          hd: workspaceDomainHint,
        },
      },
    });

    if (error) {
      console.error('Google sign-in failed', error.message);
    }
  }

  return (
    <main>
      <h1>Owner sign in</h1>
      <p>Sign in with your Google Workspace account to continue.</p>
      {errorMessage ? (
        <p role="alert" className="status">
          {errorMessage}
        </p>
      ) : null}
      <button type="button" onClick={() => void signInWithGoogle()}>
        Sign in with Google
      </button>
    </main>
  );
}
