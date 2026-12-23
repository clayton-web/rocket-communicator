import {
  canonicalPropertyKey,
  normalizeEmail,
  normalizePersonName,
  normalizePhone,
  normalizePropertyAddress,
  normalizeUnitKey,
  validateContactIngestDocument,
  validateContactIngestParty,
  validateContactIngestProperty,
} from '@aicaa/rocket-core';

import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';
import { persistenceValidation } from '../errors/persistence-errors.js';
import { contactIntelligenceId } from './ids.js';

type Client = DbClient | DbTransaction;

export interface ContactIngestParty {
  readonly ingestKey: string;
  readonly displayName: string;
  readonly partyKind: 'person' | 'organization';
  readonly emails?: readonly string[];
  readonly phones?: readonly string[];
  readonly recipientId?: string | null;
}

export interface ContactIngestProperty {
  readonly address: string;
  readonly unitLabel?: string | null;
  readonly operationalStatus?: string | null;
}

export interface ContactIngestDocument {
  readonly sha256: string;
  readonly sourceSystem: string;
  readonly driveFileId?: string | null;
  readonly driveLink?: string | null;
  readonly dropboxSignRequestId?: string | null;
  readonly documentType: string;
  readonly completionDate?: string | null;
  readonly effectiveDate?: string | null;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly termType?: string | null;
  readonly auditTrailStatus?: string | null;
  readonly isDuplicateIgnored?: boolean;
  readonly duplicateOfSha256?: string | null;
}

export interface ContactIngestRelationship {
  readonly ingestKey: string;
  readonly partyIngestKey?: string | null;
  readonly propertyAddress: string;
  readonly unitLabel?: string | null;
  readonly documentSha256?: string | null;
  readonly relationshipRole: string;
  readonly temporalStatus: 'current' | 'historical';
  readonly contractualVerification: string;
  readonly operationalVerification: string;
  readonly completionDate?: string | null;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly termType?: string | null;
  readonly isLatestContractual?: boolean;
}

export interface ContactIngestEvidence {
  readonly entityType: string;
  readonly entityIngestKey: string;
  readonly fieldName: string;
  readonly observedValue?: string | null;
  readonly sourceSystem: string;
  readonly sourceRef?: string | null;
  readonly documentSha256?: string | null;
  readonly verificationStatus: string;
}

export interface ContactIngestConflict {
  readonly entityType: string;
  readonly entityIngestKey: string;
  readonly fieldName: string;
  readonly leftValue?: string | null;
  readonly rightValue?: string | null;
  readonly summary: string;
}

export interface ContactIngestBatch {
  readonly organizationId: string;
  readonly provider: string;
  readonly cursorKey?: string | null;
  readonly parties?: readonly ContactIngestParty[];
  readonly properties?: readonly ContactIngestProperty[];
  readonly documents?: readonly ContactIngestDocument[];
  readonly relationships?: readonly ContactIngestRelationship[];
  readonly evidence?: readonly ContactIngestEvidence[];
  readonly conflicts?: readonly ContactIngestConflict[];
}

export interface ContactIngestResult {
  readonly partiesUpserted: number;
  readonly propertiesUpserted: number;
  readonly documentsUpserted: number;
  readonly documentsIgnoredAsDuplicate: number;
  readonly relationshipsUpserted: number;
  readonly skippedDuplicateDocuments: number;
  readonly cursorKey: string | null;
}

function now(): Date {
  return new Date();
}

async function upsertParty(db: Client, organizationId: string, party: ContactIngestParty) {
  const validation = validateContactIngestParty(party);
  if (!validation.ok) {
    throw persistenceValidation(`Party ingest rejected: ${validation.errors.join(', ')}`);
  }
  const id = contactIntelligenceId('cip', organizationId, party.ingestKey);
  const stamp = now();
  await db.ciParty.upsert({
    where: { id },
    create: {
      id,
      organizationId,
      partyKind: party.partyKind,
      displayName: party.displayName,
      nameNormalized: normalizePersonName(party.displayName),
      recipientId: party.recipientId ?? null,
      updatedAt: stamp,
    },
    update: {
      displayName: party.displayName,
      nameNormalized: normalizePersonName(party.displayName),
      recipientId: party.recipientId ?? null,
      partyKind: party.partyKind,
    },
  });
  await db.ciExternalIdentity.upsert({
    where: {
      organizationId_sourceSystem_entityType_externalId: {
        organizationId,
        sourceSystem: 'ingest',
        entityType: 'party',
        externalId: party.ingestKey,
      },
    },
    create: {
      id: contactIntelligenceId('cix', organizationId, `party:${party.ingestKey}`),
      organizationId,
      entityType: 'party',
      entityId: id,
      sourceSystem: 'ingest',
      externalId: party.ingestKey,
      verifiedBasis: 'ingest_key',
      updatedAt: stamp,
    },
    update: { entityId: id },
  });
  for (const email of party.emails ?? []) {
    const normalized = normalizeEmail(email);
    if (!normalized) continue;
    const methodId = contactIntelligenceId('cim', organizationId, `${id}:email:${normalized}`);
    await db.ciContactMethod.upsert({
      where: { id: methodId },
      create: {
        id: methodId,
        organizationId,
        partyId: id,
        methodKind: 'email',
        valueRaw: email,
        valueNormalized: normalized,
        verificationStatus: 'unverified',
        updatedAt: stamp,
      },
      update: { valueRaw: email, valueNormalized: normalized },
    });
  }
  for (const phone of party.phones ?? []) {
    const normalized = normalizePhone(phone);
    if (!normalized?.e164) continue;
    const methodId = contactIntelligenceId('cim', organizationId, `${id}:phone:${normalized.e164}`);
    await db.ciContactMethod.upsert({
      where: { id: methodId },
      create: {
        id: methodId,
        organizationId,
        partyId: id,
        methodKind: 'phone',
        valueRaw: phone,
        valueNormalized: normalized.e164,
        verificationStatus: 'unverified',
        updatedAt: stamp,
      },
      update: { valueRaw: phone, valueNormalized: normalized.e164 },
    });
  }
  return id;
}

async function upsertProperty(db: Client, organizationId: string, property: ContactIngestProperty) {
  const validation = validateContactIngestProperty(property);
  if (!validation.ok) {
    throw persistenceValidation(`Property ingest rejected: ${validation.errors.join(', ')}`);
  }
  const normalized = normalizePropertyAddress(property.address, property.unitLabel ?? null);
  if (!normalized) {
    throw persistenceValidation('Property ingest rejected: address could not be normalized');
  }
  const buildingKey = [
    normalized.civicNumber,
    normalized.streetName?.replace(/\s+/g, '-'),
    normalized.streetSuffix,
  ]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('-');
  const canonicalKey = buildingKey.length > 0 ? buildingKey : normalized.canonicalKey;
  const id = contactIntelligenceId('cpr', organizationId, canonicalKey);
  const stamp = now();
  const operationalStatus = property.operationalStatus ?? 'unknown';
  await db.ciProperty.upsert({
    where: { organizationId_canonicalKey: { organizationId, canonicalKey } },
    create: {
      id,
      organizationId,
      canonicalKey,
      addressNormalized: normalized.addressNormalized,
      civicNumber: normalized.civicNumber,
      streetName: normalized.streetName,
      streetSuffix: normalized.streetSuffix,
      city: normalized.city,
      operationalStatus,
      updatedAt: stamp,
    },
    update: {
      addressNormalized: normalized.addressNormalized,
      civicNumber: normalized.civicNumber,
      streetName: normalized.streetName,
      streetSuffix: normalized.streetSuffix,
      city: normalized.city,
    },
  });
  const stored = await db.ciProperty.findFirst({
    where: { organizationId, canonicalKey },
  });
  const propertyId = stored?.id ?? id;
  const unitKey = normalizeUnitKey(property.unitLabel ?? normalized.unitKey) ?? 'main';
  const unitId = contactIntelligenceId('cun', organizationId, `${propertyId}:${unitKey}`);
  await db.ciUnit.upsert({
    where: {
      organizationId_propertyId_unitKey: { organizationId, propertyId, unitKey },
    },
    create: {
      id: unitId,
      organizationId,
      propertyId,
      unitKey,
      unitLabel: property.unitLabel ?? unitKey,
      operationalOccupancyStatus: 'unknown',
      updatedAt: stamp,
    },
    update: { unitLabel: property.unitLabel ?? unitKey },
  });
  return { propertyId, unitId, canonicalKey: normalized.canonicalKey };
}

async function upsertDocument(
  db: Client,
  organizationId: string,
  document: ContactIngestDocument,
): Promise<{ id: string; ignored: boolean }> {
  const validation = validateContactIngestDocument(document);
  if (!validation.ok) {
    throw persistenceValidation(`Document ingest rejected: ${validation.errors.join(', ')}`);
  }
  const ignored = document.isDuplicateIgnored === true;
  if (ignored) {
    const existingCanonical = await db.ciDocument.findFirst({
      where: { organizationId, sha256: document.sha256, isDuplicateIgnored: false },
    });
    const id = contactIntelligenceId(
      'cid',
      organizationId,
      `dup:${document.driveFileId ?? document.sha256}`,
    );
    const stamp = now();
    await db.ciDocument.upsert({
      where: { id },
      create: {
        id,
        organizationId,
        sha256: document.sha256,
        sourceSystem: document.sourceSystem,
        driveFileId: document.driveFileId ?? null,
        driveLink: document.driveLink ?? null,
        dropboxSignRequestId: document.dropboxSignRequestId ?? null,
        documentType: document.documentType,
        completionDate: document.completionDate ?? null,
        effectiveDate: document.effectiveDate ?? null,
        termStart: document.termStart ?? null,
        termEnd: document.termEnd ?? null,
        termType: document.termType ?? null,
        auditTrailStatus: document.auditTrailStatus ?? 'unknown',
        isDuplicateIgnored: true,
        duplicateOfDocumentId: existingCanonical?.id ?? null,
        updatedAt: stamp,
      },
      update: {
        isDuplicateIgnored: true,
        duplicateOfDocumentId: existingCanonical?.id ?? null,
      },
    });
    return { id, ignored: true };
  }

  const existing = await db.ciDocument.findFirst({
    where: { organizationId, sha256: document.sha256, isDuplicateIgnored: false },
  });
  const id = existing?.id ?? contactIntelligenceId('cid', organizationId, document.sha256);
  const stamp = now();
  await db.ciDocument.upsert({
    where: { id },
    create: {
      id,
      organizationId,
      sha256: document.sha256,
      sourceSystem: document.sourceSystem,
      driveFileId: document.driveFileId ?? null,
      driveLink: document.driveLink ?? null,
      dropboxSignRequestId: document.dropboxSignRequestId ?? null,
      documentType: document.documentType,
      completionDate: document.completionDate ?? null,
      effectiveDate: document.effectiveDate ?? null,
      termStart: document.termStart ?? null,
      termEnd: document.termEnd ?? null,
      termType: document.termType ?? null,
      auditTrailStatus: document.auditTrailStatus ?? 'unknown',
      isDuplicateIgnored: false,
      updatedAt: stamp,
    },
    update: {
      driveFileId: document.driveFileId ?? existing?.driveFileId ?? null,
      driveLink: document.driveLink ?? existing?.driveLink ?? null,
      dropboxSignRequestId: document.dropboxSignRequestId ?? existing?.dropboxSignRequestId ?? null,
      documentType: document.documentType,
      completionDate: document.completionDate ?? existing?.completionDate ?? null,
      termStart: document.termStart ?? existing?.termStart ?? null,
      termEnd: document.termEnd ?? existing?.termEnd ?? null,
      termType: document.termType ?? existing?.termType ?? null,
    },
  });
  return { id, ignored: false };
}

/**
 * Repeatable, resumable, duplicate-safe ingest. Canonical keys, SHA-256 hashes,
 * and is_duplicate_ignored flags keep a second run from creating extra records.
 * Parties are keyed by ingestKey, never merged by display name alone.
 */
export async function ingestContactIntelligenceBatch(
  db: Client,
  batch: ContactIngestBatch,
): Promise<ContactIngestResult> {
  const organizationId = batch.organizationId;
  let partiesUpserted = 0;
  let propertiesUpserted = 0;
  let documentsUpserted = 0;
  let documentsIgnoredAsDuplicate = 0;
  let relationshipsUpserted = 0;
  let skippedDuplicateDocuments = 0;

  const partyIds = new Map<string, string>();
  for (const party of batch.parties ?? []) {
    partyIds.set(party.ingestKey, await upsertParty(db, organizationId, party));
    partiesUpserted += 1;
  }

  for (const property of batch.properties ?? []) {
    await upsertProperty(db, organizationId, property);
    propertiesUpserted += 1;
  }

  const documentIds = new Map<string, string>();
  for (const document of batch.documents ?? []) {
    const stored = await upsertDocument(db, organizationId, document);
    if (stored.ignored) {
      documentsIgnoredAsDuplicate += 1;
      skippedDuplicateDocuments += 1;
    } else {
      documentIds.set(document.sha256, stored.id);
      documentsUpserted += 1;
    }
  }

  for (const relationship of batch.relationships ?? []) {
    if (relationship.documentSha256) {
      const canonical = (batch.documents ?? []).find(
        (document) =>
          document.sha256 === relationship.documentSha256 && document.isDuplicateIgnored !== true,
      );
      const ignoredOnly =
        !canonical &&
        (batch.documents ?? []).some(
          (document) =>
            document.sha256 === relationship.documentSha256 && document.isDuplicateIgnored === true,
        );
      if (ignoredOnly) {
        skippedDuplicateDocuments += 1;
        continue;
      }
    }
    const located = await upsertProperty(db, organizationId, {
      address: relationship.propertyAddress,
      unitLabel: relationship.unitLabel ?? null,
    });
    const partyId = relationship.partyIngestKey
      ? (partyIds.get(relationship.partyIngestKey) ??
        contactIntelligenceId('cip', organizationId, relationship.partyIngestKey))
      : null;
    const documentId = relationship.documentSha256
      ? (documentIds.get(relationship.documentSha256) ??
        (
          await db.ciDocument.findFirst({
            where: {
              organizationId,
              sha256: relationship.documentSha256,
              isDuplicateIgnored: false,
            },
          })
        )?.id ??
        null)
      : null;
    const id = contactIntelligenceId('cir', organizationId, relationship.ingestKey);
    const stamp = now();
    await db.ciRelationship.upsert({
      where: { id },
      create: {
        id,
        organizationId,
        partyId,
        propertyId: located.propertyId,
        unitId: located.unitId,
        documentId,
        relationshipRole: relationship.relationshipRole,
        temporalStatus: relationship.temporalStatus,
        contractualVerification: relationship.contractualVerification,
        operationalVerification: relationship.operationalVerification,
        completionDate: relationship.completionDate ?? null,
        termStart: relationship.termStart ?? null,
        termEnd: relationship.termEnd ?? null,
        termType: relationship.termType ?? null,
        isLatestContractual: relationship.isLatestContractual === true,
        updatedAt: stamp,
      },
      update: {
        partyId,
        propertyId: located.propertyId,
        unitId: located.unitId,
        documentId,
        relationshipRole: relationship.relationshipRole,
        temporalStatus: relationship.temporalStatus,
        contractualVerification: relationship.contractualVerification,
        operationalVerification: relationship.operationalVerification,
        completionDate: relationship.completionDate ?? null,
        termStart: relationship.termStart ?? null,
        termEnd: relationship.termEnd ?? null,
        termType: relationship.termType ?? null,
        isLatestContractual: relationship.isLatestContractual === true,
      },
    });
    relationshipsUpserted += 1;
  }

  for (const evidence of batch.evidence ?? []) {
    const entityId =
      evidence.entityType === 'party'
        ? (partyIds.get(evidence.entityIngestKey) ??
          contactIntelligenceId('cip', organizationId, evidence.entityIngestKey))
        : evidence.entityType === 'relationship'
          ? contactIntelligenceId('cir', organizationId, evidence.entityIngestKey)
          : evidence.entityIngestKey;
    const documentId = evidence.documentSha256
      ? (documentIds.get(evidence.documentSha256) ?? null)
      : null;
    const sourceRef = evidence.sourceRef ?? '';
    const id = contactIntelligenceId(
      'cie',
      organizationId,
      `${evidence.entityType}:${entityId}:${evidence.fieldName}:${evidence.sourceSystem}:${sourceRef}`,
    );
    await db.ciFieldEvidence.upsert({
      where: { id },
      create: {
        id,
        organizationId,
        entityType: evidence.entityType,
        entityId,
        fieldName: evidence.fieldName,
        observedValue: evidence.observedValue ?? null,
        sourceSystem: evidence.sourceSystem,
        sourceRef: evidence.sourceRef ?? null,
        documentId,
        verificationStatus: evidence.verificationStatus,
      },
      update: {
        observedValue: evidence.observedValue ?? null,
        verificationStatus: evidence.verificationStatus,
        documentId,
      },
    });
  }

  for (const conflict of batch.conflicts ?? []) {
    const entityId =
      conflict.entityType === 'party'
        ? (partyIds.get(conflict.entityIngestKey) ??
          contactIntelligenceId('cip', organizationId, conflict.entityIngestKey))
        : conflict.entityIngestKey;
    const id = contactIntelligenceId(
      'cic',
      organizationId,
      `${conflict.entityType}:${entityId}:${conflict.fieldName}`,
    );
    const stamp = now();
    await db.ciConflict.upsert({
      where: { id },
      create: {
        id,
        organizationId,
        entityType: conflict.entityType,
        entityId,
        fieldName: conflict.fieldName,
        leftValue: conflict.leftValue ?? null,
        rightValue: conflict.rightValue ?? null,
        summary: conflict.summary,
        status: 'open',
        updatedAt: stamp,
      },
      update: {
        leftValue: conflict.leftValue ?? null,
        rightValue: conflict.rightValue ?? null,
        summary: conflict.summary,
      },
    });
  }

  const stamp = now();
  await db.ciIngestRun.upsert({
    where: { organizationId_provider: { organizationId, provider: batch.provider } },
    create: {
      id: contactIntelligenceId('cii', organizationId, batch.provider),
      organizationId,
      provider: batch.provider,
      cursorKey: batch.cursorKey ?? null,
      lastStatus: 'completed',
      statsJson: {
        partiesUpserted,
        propertiesUpserted,
        documentsUpserted,
        documentsIgnoredAsDuplicate,
        relationshipsUpserted,
      },
      lastRunAt: stamp,
      updatedAt: stamp,
    },
    update: {
      cursorKey: batch.cursorKey ?? null,
      lastStatus: 'completed',
      statsJson: {
        partiesUpserted,
        propertiesUpserted,
        documentsUpserted,
        documentsIgnoredAsDuplicate,
        relationshipsUpserted,
      },
      lastRunAt: stamp,
    },
  });

  return {
    partiesUpserted,
    propertiesUpserted,
    documentsUpserted,
    documentsIgnoredAsDuplicate,
    relationshipsUpserted,
    skippedDuplicateDocuments,
    cursorKey: batch.cursorKey ?? null,
  };
}

export async function readContactIngestCursor(
  db: Client,
  organizationId: string,
  provider: string,
): Promise<string | null> {
  const row = await db.ciIngestRun.findFirst({ where: { organizationId, provider } });
  return row?.cursorKey ?? null;
}

export { canonicalPropertyKey };
