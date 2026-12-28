'use server';

import { revalidatePath } from 'next/cache';
import { requireOwnerPage } from '@/lib/owner/require-owner-page';
import { getDb } from '@/lib/db/server';
import { recordOwnerCommunicationsAttentionDecision } from '@/lib/attention/communications-service';
import type { EmailAttentionState } from '@aicaa/domain';

export async function decideCommunicationsAttentionAction(formData: FormData): Promise<void> {
  const authenticated = await requireOwnerPage('/attention');
  const communicationEventId = String(formData.get('communicationEventId') ?? '');
  const decision = String(formData.get('decision') ?? '') as EmailAttentionState;
  if (!communicationEventId) {
    return;
  }
  const db = await getDb();
  await recordOwnerCommunicationsAttentionDecision(
    {
      owner: authenticated.actor,
      db,
      now: new Date().toISOString(),
      requestId: 'owner_attention_decision',
    },
    { communicationEventId, decision },
  );
  revalidatePath('/attention');
}
