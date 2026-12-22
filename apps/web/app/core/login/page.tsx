import { Suspense } from 'react';
import { getAuthConfig } from '@/lib/auth/config';
import { LoginPageContent } from '@/app/login/login-page-content';

export const dynamic = 'force-dynamic';

export default function CoreLoginPage() {
  const { ownerWorkspaceDomain } = getAuthConfig();

  return (
    <Suspense
      fallback={
        <main>
          <h1>Owner sign in</h1>
        </main>
      }
    >
      <LoginPageContent
        workspaceDomainHint={ownerWorkspaceDomain}
        callbackPath="/core/auth/callback"
        defaultNextPath="/core"
        useCorePublicOrigin
      />
    </Suspense>
  );
}
