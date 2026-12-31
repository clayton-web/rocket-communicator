import { requireOwnerPage } from '@/lib/owner/require-owner-page';
import { GrantGmailDraftPermissionButton } from '../_components/grant-gmail-draft-permission-button';

export const dynamic = 'force-dynamic';

/** Owner-only entry point for incremental gmail.compose consent. */
export default async function CoreGmailPermissionPage() {
  await requireOwnerPage('/core/gmail-permission');
  return (
    <main>
      <h1>Gmail draft permission</h1>
      <p>Grant Gmail draft permission to save conversation drafts without sending.</p>
      <GrantGmailDraftPermissionButton />
    </main>
  );
}
