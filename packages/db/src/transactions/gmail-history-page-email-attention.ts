import {
  buildEmailAttentionAuditNote,
  isGmailPersistEligible,
  normalizeEmailIntelligenceSender,
  recognizeProfessionalEmail,
  type CommunicationEvent,
  type GmailPersistPolicy,
} from '../../../domain/dist/index.js';
import type { DbTransaction } from '../client/create-prisma-client.js';
import {
  createEmailAttentionRecognitions,
  listEmailAttentionByEventIds,
  listOwnerCorrectedEmailAttentionEventIds,
  refreshEmailAttentionRecognition,
} from '../repositories/email-attention-repository.js';
import { createAuditEvents } from '../repositories/audit-repository.js';
import { listActiveRecipients } from '../repositories/recipient-repository.js';
import { listGmailExcludedSenderAddresses } from '../repositories/gmail-sender-exclusion-repository.js';

/**
 * Recognition audit ids must stay unique across every history page in a run.
 * `communicationEventId` is stable across retries, so a replayed page keeps the
 * same id and `skipDuplicates` remains idempotent.
 */
export function attentionRecognizedAuditId(communicationEventId: string): string {
  const id = `aei_${communicationEventId}`;
  return id.length <= 64 ? id : `aei_${communicationEventId.slice(-60)}`;
}

/**
 * Page-level Email Intelligence recognition for a Gmail history commit.
 *
 * Prefetches contacts, exclusions, prior attention, and Owner corrections once,
 * then writes new attention rows and recognition audits in batches. Re-ingest
 * still refreshes existing rows individually so Keep/Later/Dismiss and Owner
 * corrections stay intact.
 */
export async function persistGmailHistoryPageEmailAttention(
  tx: DbTransaction,
  input: {
    organizationId: string;
    accountId: string;
    ingestRunId: string;
    syncedAt: string;
    persistPolicy: GmailPersistPolicy;
    events: CommunicationEvent[];
  },
): Promise<void> {
  const eligibleEvents: CommunicationEvent[] = [];
  const recognizedEventIds = new Set<string>();
  for (const event of input.events) {
    if (!isGmailPersistEligible(event.labelIds, input.persistPolicy)) {
      continue;
    }
    if (recognizedEventIds.has(event.id)) {
      continue;
    }
    recognizedEventIds.add(event.id);
    eligibleEvents.push(event);
  }
  if (eligibleEvents.length === 0) {
    return;
  }

  const contacts = (await listActiveRecipients(tx, input.organizationId)).flatMap((recipient) => {
    const emailNormalized = normalizeEmailIntelligenceSender(recipient.email);
    return emailNormalized
      ? [{ emailNormalized, relationshipLabel: recipient.relationshipLabel ?? null }]
      : [];
  });
  const excludedSenders = await listGmailExcludedSenderAddresses(tx, input.organizationId);
  const eventIds = eligibleEvents.map((event) => event.id);
  const existingAttention = await listEmailAttentionByEventIds(tx, input.organizationId, eventIds);
  const attentionByEventId = new Map(
    existingAttention.map((attention) => [String(attention.communicationEventId), attention]),
  );
  const correctedEventIds = await listOwnerCorrectedEmailAttentionEventIds(
    tx,
    input.organizationId,
    existingAttention.map((attention) => attention.communicationEventId),
  );

  const createdAttention: Array<{
    organizationId: string;
    communicationEventId: string;
    communicationAccountId: string;
    providerThreadId: string;
    category: ReturnType<typeof recognizeProfessionalEmail>['category'];
    attentionLevel: ReturnType<typeof recognizeProfessionalEmail>['attentionLevel'];
    recognizedAt: string;
  }> = [];
  const createdAudits: Array<{
    id: string;
    organizationId: string;
    actorKind: 'system';
    systemId: string;
    communicationAccountId: string;
    communicationEventId: string;
    gmailSyncRunId: string;
    action: string;
    outcome: 'succeeded';
    note: string;
    recordedAt: string;
  }> = [];

  for (const event of eligibleEvents) {
    const recognition = recognizeProfessionalEmail({
      fromAddress: event.fromAddress,
      subject: event.subject,
      snippet: event.snippet,
      labelIds: event.labelIds,
      contacts,
      excludedSenders,
    });
    const priorAttention = attentionByEventId.get(event.id) ?? null;
    if (priorAttention) {
      await refreshEmailAttentionRecognition(tx, {
        existing: priorAttention,
        communicationAccountId: event.accountId ?? input.accountId,
        providerThreadId: event.providerThreadId,
        category: recognition.category,
        attentionLevel: recognition.attentionLevel,
        recognizedAt: input.syncedAt,
        preserveOwnerClassification:
          priorAttention.state !== 'open' || correctedEventIds.has(event.id),
      });
      continue;
    }

    createdAttention.push({
      organizationId: input.organizationId,
      communicationEventId: event.id,
      communicationAccountId: event.accountId ?? input.accountId,
      providerThreadId: event.providerThreadId,
      category: recognition.category,
      attentionLevel: recognition.attentionLevel,
      recognizedAt: input.syncedAt,
    });
    createdAudits.push({
      id: attentionRecognizedAuditId(event.id),
      organizationId: input.organizationId,
      actorKind: 'system',
      systemId: 'email_intelligence',
      communicationAccountId: input.accountId,
      communicationEventId: event.id,
      gmailSyncRunId: input.ingestRunId,
      action: 'email_intelligence.attention_recognized',
      outcome: 'succeeded',
      note: buildEmailAttentionAuditNote({
        decision: 'recognized',
        communicationEventId: event.id,
        providerThreadId: event.providerThreadId,
        category: recognition.category,
        attentionLevel: recognition.attentionLevel,
        state: 'open',
        reasonCodes: recognition.reasonCodes,
      }),
      recordedAt: input.syncedAt,
    });
  }

  await createEmailAttentionRecognitions(tx, createdAttention);
  await createAuditEvents(tx, createdAudits);
}
