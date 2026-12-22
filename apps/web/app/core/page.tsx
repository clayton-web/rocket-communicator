import { requireOwnerPage } from '@/lib/owner/require-owner-page';
import { readLatestOwnerThreadForPage } from '@/lib/core/latest-thread';
import { isAttachmentsEnabled } from '@/lib/core/attachments/http';
import { CoreChat } from './_components/core-chat';

export const dynamic = 'force-dynamic';

/**
 * /core — the basic web conversation (Director direction, Dec 15, 2026). Opens straight into
 * the conversation, as Android rc4 does, behind the existing Owner session gate. In
 * Production that gate admits only OWNER_USER_ID.
 *
 * The owner's latest thread is read here on the server, scoped to the owner's organization
 * and actor, and passed to the chat, so /core opens the same thread on any browser or
 * device without a new API or contract change.
 */
export default async function CorePage() {
  const owner = await requireOwnerPage('/core');
  const serverLatest = await readLatestOwnerThreadForPage({
    organizationId: owner.actor.organizationId,
    actorId: owner.actor.ownerId,
  });
  return <CoreChat serverLatest={serverLatest} attachmentsEnabled={isAttachmentsEnabled()} />;
}
