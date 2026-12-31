'use client';

import { startGmailOAuthNavigation } from '@/lib/owner/api-client';

/** Top-level form POST to the existing Owner OAuth start route, then Google. */
export function GrantGmailDraftPermissionButton() {
  return (
    <button type="button" onClick={() => startGmailOAuthNavigation('/core')}>
      Grant Gmail draft permission
    </button>
  );
}
