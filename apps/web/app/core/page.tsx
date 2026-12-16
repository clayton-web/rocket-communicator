import { requireOwnerPage } from '@/lib/owner/require-owner-page';
import { CoreChat } from './_components/core-chat';

export const dynamic = 'force-dynamic';

/**
 * /core — the basic web conversation (Director direction, Dec 15, 2026). Opens straight into
 * the conversation, as Android rc4 does, behind the existing Owner session gate. In
 * Production that gate admits only OWNER_USER_ID.
 */
export default async function CorePage() {
  await requireOwnerPage('/core');
  return <CoreChat />;
}
