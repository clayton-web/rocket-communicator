import type { ContactIntelligenceSnapshot } from '@aicaa/rocket-core';

import type { DbClient, DbTransaction } from '../client/create-prisma-client.js';

type Client = DbClient | DbTransaction;

export async function loadContactIntelligenceSnapshot(
  db: Client,
  organizationId: string,
): Promise<ContactIntelligenceSnapshot> {
  const [parties, methods, properties, units, documents, relationships, evidence, conflicts] =
    await Promise.all([
      db.ciParty.findMany({ where: { organizationId } }),
      db.ciContactMethod.findMany({ where: { organizationId } }),
      db.ciProperty.findMany({ where: { organizationId } }),
      db.ciUnit.findMany({ where: { organizationId } }),
      db.ciDocument.findMany({ where: { organizationId } }),
      db.ciRelationship.findMany({ where: { organizationId } }),
      db.ciFieldEvidence.findMany({ where: { organizationId } }),
      db.ciConflict.findMany({ where: { organizationId } }),
    ]);

  return {
    parties: parties.map((row) => ({
      id: row.id,
      partyKind: row.partyKind === 'organization' ? 'organization' : 'person',
      displayName: row.displayName,
      nameNormalized: row.nameNormalized,
    })),
    methods: methods.map((row) => ({
      id: row.id,
      partyId: row.partyId,
      methodKind:
        row.methodKind === 'phone' ? 'phone' : row.methodKind === 'email' ? 'email' : 'other',
      valueRaw: row.valueRaw,
      valueNormalized: row.valueNormalized,
    })),
    properties: properties.map((row) => ({
      id: row.id,
      canonicalKey: row.canonicalKey,
      addressNormalized: row.addressNormalized,
      civicNumber: row.civicNumber,
      streetName: row.streetName,
      streetSuffix: row.streetSuffix,
      city: row.city,
      operationalStatus: row.operationalStatus,
    })),
    units: units.map((row) => ({
      id: row.id,
      propertyId: row.propertyId,
      unitKey: row.unitKey,
      unitLabel: row.unitLabel,
      operationalOccupancyStatus: row.operationalOccupancyStatus,
    })),
    documents: documents.map((row) => ({
      id: row.id,
      sha256: row.sha256,
      driveFileId: row.driveFileId,
      driveLink: row.driveLink,
      dropboxSignRequestId: row.dropboxSignRequestId,
      documentType: row.documentType,
      completionDate: row.completionDate,
      effectiveDate: row.effectiveDate,
      termStart: row.termStart,
      termEnd: row.termEnd,
      termType: row.termType,
      auditTrailStatus: row.auditTrailStatus,
      isDuplicateIgnored: row.isDuplicateIgnored,
    })),
    relationships: relationships.map((row) => ({
      id: row.id,
      partyId: row.partyId,
      propertyId: row.propertyId,
      unitId: row.unitId,
      documentId: row.documentId,
      relationshipRole: row.relationshipRole,
      temporalStatus: row.temporalStatus === 'historical' ? 'historical' : 'current',
      contractualVerification: row.contractualVerification,
      operationalVerification: row.operationalVerification,
      completionDate: row.completionDate,
      termStart: row.termStart,
      termEnd: row.termEnd,
      termType: row.termType,
      isLatestContractual: row.isLatestContractual,
    })),
    evidence: evidence.map((row) => ({
      entityType: row.entityType,
      entityId: row.entityId,
      fieldName: row.fieldName,
      verificationStatus: row.verificationStatus,
      sourceSystem: row.sourceSystem,
      sourceRef: row.sourceRef,
    })),
    conflicts: conflicts.map((row) => ({
      entityType: row.entityType,
      entityId: row.entityId,
      fieldName: row.fieldName,
      status: row.status,
      summary: row.summary,
    })),
  };
}
