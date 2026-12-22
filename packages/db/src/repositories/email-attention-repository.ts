import {
  isEmailAttentionCategory,
  isEmailAttentionLevel,
  isEmailAttentionState,
  type EmailAttentionCategory,
  type EmailAttentionLevel,
  type EmailAttentionRecord,
  type EmailAttentionState,
} from '../../../domain/dist/index.js';
import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';
import { fromIso, mapEmailAttention } from '../mappers/domain-mappers.js';
import { persistenceValidation } from '../errors/persistence-errors.js';

type Client = DbClient | DbTransaction;

function attentionIdForEvent(communicationEventId: string): string {
  const candidate = `ea_${communicationEventId}`;
  return candidate.length <= 64 ? candidate : candidate.slice(0, 64);
}

export async function listEmailAttentionByOrganization(
  db: Client,
  organizationId: string,
): Promise<EmailAttentionRecord[]> {
  const rows = await db.emailAttention.findMany({
    where: { organizationId, state: { not: 'dismiss' } },
    orderBy: [{ recognizedAt: 'desc' }, { id: 'desc' }],
  });
  return rows.map(mapEmailAttention);
}

export async function listEmailAttentionByThreadId(
  db: Client,
  organizationId: string,
  providerThreadId: string,
): Promise<EmailAttentionRecord[]> {
  const rows = await db.emailAttention.findMany({
    where: { organizationId, providerThreadId },
    orderBy: [{ recognizedAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(mapEmailAttention);
}

export async function getEmailAttentionByEventId(
  db: Client,
  organizationId: string,
  communicationEventId: string,
): Promise<EmailAttentionRecord | null> {
  const row = await db.emailAttention.findUnique({
    where: {
      organizationId_communicationEventId: {
        organizationId,
        communicationEventId,
      },
    },
  });
  return row ? mapEmailAttention(row) : null;
}

/**
 * Create or refresh recognition fields. Owner state and shown markers are preserved so a
 * later sync cannot undo Keep/Later/Dismiss or reset duplicate-processing markers.
 */
export async function upsertEmailAttentionRecognition(
  db: Client,
  input: {
    organizationId: string;
    communicationEventId: string;
    communicationAccountId?: string | null;
    providerThreadId: string;
    category: EmailAttentionCategory;
    attentionLevel: EmailAttentionLevel;
    recognizedAt: string;
  },
): Promise<EmailAttentionRecord> {
  if (!isEmailAttentionCategory(input.category) || !isEmailAttentionLevel(input.attentionLevel)) {
    throw persistenceValidation('EmailAttention recognition values are invalid.');
  }
  const recognizedAt = fromIso(input.recognizedAt);
  if (!recognizedAt) {
    throw persistenceValidation('EmailAttention recognizedAt is invalid.');
  }

  const existing = await db.emailAttention.findUnique({
    where: {
      organizationId_communicationEventId: {
        organizationId: input.organizationId,
        communicationEventId: input.communicationEventId,
      },
    },
  });

  if (existing) {
    const ownerCorrection = await db.auditEvent.findFirst({
      where: {
        organizationId: input.organizationId,
        communicationEventId: input.communicationEventId,
        action: 'email_intelligence.correction',
      },
      select: { id: true },
    });
    const preserveOwnerClassification = existing.state !== 'open' || ownerCorrection != null;
    const row = await db.emailAttention.update({
      where: { id: existing.id },
      data: {
        providerThreadId: input.providerThreadId,
        communicationAccountId: input.communicationAccountId ?? existing.communicationAccountId,
        category: preserveOwnerClassification ? existing.category : input.category,
        attentionLevel: preserveOwnerClassification
          ? existing.attentionLevel
          : input.attentionLevel,
        recognizedAt,
      },
    });
    return mapEmailAttention(row);
  }

  const row = await db.emailAttention.create({
    data: {
      id: attentionIdForEvent(input.communicationEventId),
      organizationId: input.organizationId,
      communicationEventId: input.communicationEventId,
      communicationAccountId: input.communicationAccountId ?? null,
      providerThreadId: input.providerThreadId,
      category: input.category,
      attentionLevel: input.attentionLevel,
      state: 'open',
      laterUntil: null,
      firstShownAt: null,
      lastShownAt: null,
      recognizedAt,
    },
  });
  return mapEmailAttention(row);
}

export async function recordEmailAttentionDecision(
  db: Client,
  input: {
    organizationId: string;
    communicationEventId: string;
    state: EmailAttentionState;
    laterUntil?: string | null;
    decidedAt: string;
  },
): Promise<EmailAttentionRecord> {
  if (!isEmailAttentionState(input.state) || input.state === 'open') {
    throw persistenceValidation('EmailAttention decision must be keep, later, or dismiss.');
  }
  if (input.state === 'later' && !input.laterUntil) {
    throw persistenceValidation('EmailAttention later requires laterUntil.');
  }
  const existing = await getEmailAttentionByEventId(
    db,
    input.organizationId,
    input.communicationEventId,
  );
  if (!existing) {
    throw persistenceValidation('EmailAttention record not found for decision.');
  }
  const row = await db.emailAttention.update({
    where: { id: existing.id },
    data: {
      state: input.state,
      laterUntil: input.state === 'later' ? fromIso(input.laterUntil)! : null,
    },
  });
  return mapEmailAttention(row);
}

export async function markEmailAttentionShown(
  db: Client,
  input: {
    organizationId: string;
    communicationEventId: string;
    shownAt: string;
  },
): Promise<EmailAttentionRecord> {
  const shownAt = fromIso(input.shownAt);
  if (!shownAt) {
    throw persistenceValidation('EmailAttention shownAt is invalid.');
  }
  const existing = await getEmailAttentionByEventId(
    db,
    input.organizationId,
    input.communicationEventId,
  );
  if (!existing) {
    throw persistenceValidation('EmailAttention record not found to mark shown.');
  }
  const row = await db.emailAttention.update({
    where: { id: existing.id },
    data: {
      firstShownAt: existing.firstShownAt ? fromIso(existing.firstShownAt) : shownAt,
      lastShownAt: shownAt,
    },
  });
  return mapEmailAttention(row);
}

/** Owner category/level correction. Does not change Keep/Later/Dismiss state. */
export async function correctEmailAttentionClassification(
  db: Client,
  input: {
    organizationId: string;
    communicationEventId: string;
    category: EmailAttentionCategory;
    attentionLevel: EmailAttentionLevel;
  },
): Promise<EmailAttentionRecord> {
  if (!isEmailAttentionCategory(input.category) || !isEmailAttentionLevel(input.attentionLevel)) {
    throw persistenceValidation('EmailAttention correction values are invalid.');
  }
  const existing = await getEmailAttentionByEventId(
    db,
    input.organizationId,
    input.communicationEventId,
  );
  if (!existing) {
    throw persistenceValidation('EmailAttention record not found for correction.');
  }
  const row = await db.emailAttention.update({
    where: { id: existing.id },
    data: {
      category: input.category,
      attentionLevel: input.attentionLevel,
    },
  });
  return mapEmailAttention(row);
}
