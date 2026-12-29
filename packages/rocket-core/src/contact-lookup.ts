import {
  addressKeysMatch,
  normalizeEmail,
  normalizePersonName,
  normalizePhone,
  normalizePropertyAddress,
  phonesMatch,
} from './contact-normalize.js';

export const CONTACT_VERIFICATION_STATUSES = [
  'pdf_verified_contractual',
  'owner_confirmed_operational',
  'historical',
  'uncertain_or_conflicting',
  'awaiting_buildium',
  'unverified',
] as const;

export type ContactVerificationStatus = (typeof CONTACT_VERIFICATION_STATUSES)[number];

export const CONTACT_LOOKUP_KINDS = ['name', 'email', 'phone', 'address'] as const;
export type ContactLookupKind = (typeof CONTACT_LOOKUP_KINDS)[number];

export interface ContactLookupQuery {
  readonly raw: string;
  readonly kinds: readonly ContactLookupKind[];
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly address: string | null;
}

export interface ContactPartyRecord {
  readonly id: string;
  readonly partyKind: 'person' | 'organization';
  readonly displayName: string;
  readonly nameNormalized: string;
}

export interface ContactMethodRecord {
  readonly id: string;
  readonly partyId: string;
  readonly methodKind: 'email' | 'phone' | 'other';
  readonly valueRaw: string;
  readonly valueNormalized: string;
}

export interface ContactPropertyRecord {
  readonly id: string;
  readonly canonicalKey: string;
  readonly addressNormalized: string;
  readonly civicNumber: string | null;
  readonly streetName: string | null;
  readonly streetSuffix: string | null;
  readonly city: string | null;
  readonly operationalStatus: string;
}

export interface ContactUnitRecord {
  readonly id: string;
  readonly propertyId: string;
  readonly unitKey: string;
  readonly unitLabel: string;
  readonly operationalOccupancyStatus: string;
}

export interface ContactDocumentRecord {
  readonly id: string;
  readonly sha256: string;
  readonly driveFileId: string | null;
  readonly driveLink: string | null;
  readonly dropboxSignRequestId: string | null;
  readonly documentType: string;
  readonly completionDate: string | null;
  readonly effectiveDate: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly termType: string | null;
  readonly auditTrailStatus: string;
  readonly isDuplicateIgnored: boolean;
}

export interface ContactRelationshipRecord {
  readonly id: string;
  readonly partyId: string | null;
  readonly propertyId: string | null;
  readonly unitId: string | null;
  readonly documentId: string | null;
  readonly relationshipRole: string;
  readonly temporalStatus: 'current' | 'historical';
  readonly contractualVerification: string;
  readonly operationalVerification: string;
  readonly completionDate: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly termType: string | null;
  readonly isLatestContractual: boolean;
}

export interface ContactEvidenceRecord {
  readonly entityType: string;
  readonly entityId: string;
  readonly fieldName: string;
  readonly verificationStatus: string;
  readonly sourceSystem: string;
  readonly sourceRef: string | null;
}

export interface ContactConflictRecord {
  readonly entityType: string;
  readonly entityId: string;
  readonly fieldName: string;
  readonly status: string;
  readonly summary: string;
}

export interface ContactIntelligenceSnapshot {
  readonly parties: readonly ContactPartyRecord[];
  readonly methods: readonly ContactMethodRecord[];
  readonly properties: readonly ContactPropertyRecord[];
  readonly units: readonly ContactUnitRecord[];
  readonly documents: readonly ContactDocumentRecord[];
  readonly relationships: readonly ContactRelationshipRecord[];
  readonly evidence: readonly ContactEvidenceRecord[];
  readonly conflicts: readonly ContactConflictRecord[];
}

export interface ContactAgreementReference {
  readonly documentId: string;
  readonly documentType: string;
  readonly driveFileId: string | null;
  readonly driveLink: string | null;
  readonly sha256: string;
  readonly dropboxSignRequestId: string | null;
  readonly auditTrailStatus: string;
  readonly completionDate: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly termType: string | null;
}

export interface ContactRelationshipView {
  readonly relationshipId: string;
  readonly role: string;
  readonly temporalStatus: 'current' | 'historical';
  readonly contractualVerification: string;
  readonly operationalVerification: string;
  readonly occupancyClaim: 'contractual_only' | 'operationally_confirmed' | 'unknown';
  readonly expiredFixedTermTreatedAsEnded: false;
  readonly completionDate: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly termType: string | null;
  readonly propertyId: string | null;
  readonly unitId: string | null;
  readonly agreement: ContactAgreementReference | null;
}

export interface ContactPropertyView {
  readonly propertyId: string;
  readonly canonicalKey: string;
  readonly addressNormalized: string;
  readonly unitId: string | null;
  readonly unitKey: string | null;
  readonly unitLabel: string | null;
  readonly managementStatus: string;
  readonly assumedUnderManagement: false;
}

export interface ContactLookupMatch {
  readonly party: ContactPartyRecord | null;
  readonly contactMethods: readonly ContactMethodRecord[];
  readonly properties: readonly ContactPropertyView[];
  readonly currentContractualRelationships: readonly ContactRelationshipView[];
  readonly historicalRelationships: readonly ContactRelationshipView[];
  readonly verificationStatus: ContactVerificationStatus;
  readonly uncertainties: readonly string[];
}

export interface ContactLookupResult {
  readonly query: ContactLookupQuery;
  readonly matchCount: number;
  readonly autoMerged: false;
  readonly matches: readonly ContactLookupMatch[];
}

const LOOKUP_CUE =
  /\b(who(?:'s| is)|look(?:\s|-)?up|lookup|tenant|landlord|agreement|contact|occupant)\b/i;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?1[\s.-]*)?(?:\(?\d{3}\)?[\s.-]*)\d{3}[\s.-]*\d{4}/;
const ADDRESS_RE =
  /\b(?:(?:unit|suite|ste|apt|#)\s*[a-z0-9-]+[,\s]+)?\d{1,6}[a-z]?(?:-\d+[a-z]?)?\s+[a-z][a-z0-9.'-]*(?:\s+[a-z][a-z0-9.'-]*){0,5}/i;

export function parseContactLookupQuery(message: string): ContactLookupQuery | null {
  const raw = message.trim();
  if (raw.length === 0) return null;

  const emailMatch = EMAIL_RE.exec(raw);
  const phoneMatch = PHONE_RE.exec(raw);
  const addressMatch = ADDRESS_RE.exec(raw);
  const email = emailMatch ? normalizeEmail(emailMatch[0]) : null;
  const phone = phoneMatch ? (normalizePhone(phoneMatch[0])?.e164 ?? phoneMatch[0]) : null;
  const address = addressMatch ? addressMatch[0].trim() : null;
  const kinds: ContactLookupKind[] = [];
  if (email) kinds.push('email');
  if (phone) kinds.push('phone');
  if (address && normalizePropertyAddress(address)) kinds.push('address');

  let name: string | null = null;
  const lookUpName = /(?:look(?:\s|-)?up|lookup)\s+([^/?@]+?)(?:\s*[/,]|\s+and\b|$)/i.exec(raw);
  if (lookUpName?.[1]) {
    const candidate = normalizePersonName(
      lookUpName[1].replace(PHONE_RE, '').replace(EMAIL_RE, ''),
    );
    if (candidate.length >= 2 && !normalizePropertyAddress(candidate)) {
      name = candidate;
      kinds.push('name');
    }
  }

  const hasCue = LOOKUP_CUE.test(raw);
  if (kinds.length === 0 && !name) return null;
  if (!hasCue && !email && !phone) return null;
  if (!hasCue && kinds.length === 1 && kinds[0] === 'address') return null;

  return { raw, kinds, name, email, phone, address };
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function occupancyClaim(
  relationship: ContactRelationshipRecord,
): ContactRelationshipView['occupancyClaim'] {
  if (
    relationship.operationalVerification === 'owner_confirmed_operational' ||
    relationship.operationalVerification === 'buildium_verified'
  ) {
    return 'operationally_confirmed';
  }
  if (relationship.contractualVerification === 'pdf_verified_contractual') {
    return 'contractual_only';
  }
  return 'unknown';
}

function documentFor(
  snapshot: ContactIntelligenceSnapshot,
  documentId: string | null,
): ContactAgreementReference | null {
  if (!documentId) return null;
  const document = snapshot.documents.find((row) => row.id === documentId);
  if (!document || document.isDuplicateIgnored) return null;
  return {
    documentId: document.id,
    documentType: document.documentType,
    driveFileId: document.driveFileId,
    driveLink: document.driveLink,
    sha256: document.sha256,
    dropboxSignRequestId: document.dropboxSignRequestId,
    auditTrailStatus: document.auditTrailStatus,
    completionDate: document.completionDate,
    termStart: document.termStart,
    termEnd: document.termEnd,
    termType: document.termType,
  };
}

function relationshipView(
  snapshot: ContactIntelligenceSnapshot,
  relationship: ContactRelationshipRecord,
): ContactRelationshipView {
  return {
    relationshipId: relationship.id,
    role: relationship.relationshipRole,
    temporalStatus: relationship.temporalStatus,
    contractualVerification: relationship.contractualVerification,
    operationalVerification: relationship.operationalVerification,
    occupancyClaim: occupancyClaim(relationship),
    expiredFixedTermTreatedAsEnded: false,
    completionDate: relationship.completionDate,
    termStart: relationship.termStart,
    termEnd: relationship.termEnd,
    termType: relationship.termType,
    propertyId: relationship.propertyId,
    unitId: relationship.unitId,
    agreement: documentFor(snapshot, relationship.documentId),
  };
}

function propertyView(
  snapshot: ContactIntelligenceSnapshot,
  propertyId: string | null,
  unitId: string | null,
): ContactPropertyView | null {
  if (!propertyId) return null;
  const property = snapshot.properties.find((row) => row.id === propertyId);
  if (!property) return null;
  const unit = unitId ? snapshot.units.find((row) => row.id === unitId) : undefined;
  const managementStatus =
    property.operationalStatus === 'under_management' ||
    property.operationalStatus === 'not_under_management'
      ? property.operationalStatus
      : property.operationalStatus || 'unknown';
  return {
    propertyId: property.id,
    canonicalKey: property.canonicalKey,
    addressNormalized: property.addressNormalized,
    unitId: unit?.id ?? null,
    unitKey: unit?.unitKey ?? null,
    unitLabel: unit?.unitLabel ?? null,
    managementStatus,
    assumedUnderManagement: false,
  };
}

function verificationFor(
  relationships: readonly ContactRelationshipRecord[],
): ContactVerificationStatus {
  if (relationships.some((row) => row.contractualVerification === 'uncertain_or_conflicting')) {
    return 'uncertain_or_conflicting';
  }
  if (relationships.some((row) => row.operationalVerification === 'owner_confirmed_operational')) {
    return 'owner_confirmed_operational';
  }
  if (relationships.some((row) => row.contractualVerification === 'pdf_verified_contractual')) {
    return 'pdf_verified_contractual';
  }
  if (
    relationships.every((row) => row.temporalStatus === 'historical') &&
    relationships.length > 0
  ) {
    return 'historical';
  }
  if (relationships.some((row) => row.operationalVerification === 'awaiting_buildium')) {
    return 'awaiting_buildium';
  }
  return 'unverified';
}

function uncertaintiesFor(
  snapshot: ContactIntelligenceSnapshot,
  partyId: string | null,
  relationships: readonly ContactRelationshipRecord[],
  properties: readonly ContactPropertyView[],
): string[] {
  const notes: string[] = [];
  for (const relationship of relationships) {
    if (occupancyClaim(relationship) === 'contractual_only') {
      notes.push(
        'Contractually verified tenancy is not treated as confirmed current occupancy without operational evidence.',
      );
    }
    if (relationship.termType === 'fixed' && relationship.termEnd) {
      notes.push(
        'A fixed term end date is recorded as contractual evidence and is not treated as tenancy termination.',
      );
    }
    if (relationship.operationalVerification === 'awaiting_buildium') {
      notes.push('Operational occupancy is awaiting Buildium reconciliation.');
    }
  }
  for (const property of properties) {
    if (property.managementStatus !== 'under_management') {
      notes.push(
        'This property is not assumed to remain under active management without operational confirmation.',
      );
    }
  }
  const conflictIds = unique(
    [
      partyId,
      ...relationships.map((row) => row.id),
      ...properties.map((row) => row.propertyId),
    ].filter((value): value is string => typeof value === 'string'),
  );
  for (const conflict of snapshot.conflicts) {
    if (conflictIds.includes(conflict.entityId) && conflict.status !== 'resolved') {
      notes.push(conflict.summary);
    }
  }
  return unique(notes);
}

function methodsFor(snapshot: ContactIntelligenceSnapshot, partyId: string): ContactMethodRecord[] {
  return snapshot.methods.filter((row) => row.partyId === partyId);
}

function partyMatchesQuery(
  snapshot: ContactIntelligenceSnapshot,
  party: ContactPartyRecord,
  query: ContactLookupQuery,
): boolean {
  if (query.email) {
    const hit = methodsFor(snapshot, party.id).some(
      (method) => method.methodKind === 'email' && method.valueNormalized === query.email,
    );
    if (hit) return true;
  }
  if (query.phone) {
    const hit = methodsFor(snapshot, party.id).some(
      (method) => method.methodKind === 'phone' && phonesMatch(method.valueRaw, query.phone ?? ''),
    );
    if (hit) return true;
  }
  if (query.name && party.nameNormalized === query.name) return true;
  return false;
}

function addressMatchedUnits(
  snapshot: ContactIntelligenceSnapshot,
  address: string,
): { propertyIds: string[]; unitIds: string[] } {
  const normalized = normalizePropertyAddress(address);
  const propertyIds: string[] = [];
  const unitIds: string[] = [];
  if (!normalized) return { propertyIds, unitIds };
  for (const property of snapshot.properties) {
    const propertyHit =
      property.canonicalKey === normalized.canonicalKey ||
      addressKeysMatch(property.addressNormalized, address) ||
      addressKeysMatch(property.canonicalKey, normalized.canonicalKey);
    if (!propertyHit && normalized.civicNumber && property.civicNumber !== normalized.civicNumber) {
      continue;
    }
    if (
      !propertyHit &&
      !(
        normalized.streetName &&
        property.streetName &&
        property.streetName === normalized.streetName &&
        property.civicNumber === normalized.civicNumber
      )
    ) {
      continue;
    }
    propertyIds.push(property.id);
    for (const unit of snapshot.units.filter((row) => row.propertyId === property.id)) {
      if (!normalized.unitKey || unit.unitKey === normalized.unitKey) {
        unitIds.push(unit.id);
      }
    }
  }
  return { propertyIds: unique(propertyIds), unitIds: unique(unitIds) };
}

function buildMatch(
  snapshot: ContactIntelligenceSnapshot,
  party: ContactPartyRecord | null,
  relationships: readonly ContactRelationshipRecord[],
): ContactLookupMatch {
  const current = relationships.filter(
    (row) => row.temporalStatus === 'current' || row.isLatestContractual,
  );
  const historical = relationships.filter(
    (row) => row.temporalStatus === 'historical' && !row.isLatestContractual,
  );
  const properties = unique(
    relationships
      .map((row) => propertyView(snapshot, row.propertyId, row.unitId))
      .filter((row): row is ContactPropertyView => row !== null)
      .map((row) => JSON.stringify(row)),
  ).map((row) => JSON.parse(row) as ContactPropertyView);

  return {
    party,
    contactMethods: party ? methodsFor(snapshot, party.id) : [],
    properties,
    currentContractualRelationships: current.map((row) => relationshipView(snapshot, row)),
    historicalRelationships: historical.map((row) => relationshipView(snapshot, row)),
    verificationStatus: verificationFor(relationships),
    uncertainties: uncertaintiesFor(snapshot, party?.id ?? null, relationships, properties),
  };
}

/**
 * Read-only lookup. Multiple legitimate matches stay separate.
 * Uncertain identities are never merged.
 */
export function resolveContactLookup(
  snapshot: ContactIntelligenceSnapshot,
  query: ContactLookupQuery,
): ContactLookupResult {
  const matchedPartyIds = snapshot.parties
    .filter((party) => partyMatchesQuery(snapshot, party, query))
    .map((party) => party.id);

  const addressHits = query.address
    ? addressMatchedUnits(snapshot, query.address)
    : { propertyIds: [], unitIds: [] };

  const matches: ContactLookupMatch[] = [];

  for (const partyId of matchedPartyIds) {
    const party = snapshot.parties.find((row) => row.id === partyId) ?? null;
    const relationships = snapshot.relationships.filter((row) => row.partyId === partyId);
    matches.push(buildMatch(snapshot, party, relationships));
  }

  if (query.address && matchedPartyIds.length === 0) {
    const related = snapshot.relationships.filter((row) => {
      if (row.unitId && addressHits.unitIds.includes(row.unitId)) return true;
      if (!row.unitId && row.propertyId && addressHits.propertyIds.includes(row.propertyId)) {
        return true;
      }
      return false;
    });
    const partyIds = unique(
      related
        .map((row) => row.partyId)
        .filter((value): value is string => typeof value === 'string'),
    );
    if (partyIds.length === 0 && (addressHits.propertyIds.length > 0 || related.length > 0)) {
      matches.push(buildMatch(snapshot, null, related));
    }
    for (const partyId of partyIds) {
      const party = snapshot.parties.find((row) => row.id === partyId) ?? null;
      matches.push(
        buildMatch(
          snapshot,
          party,
          related.filter((row) => row.partyId === partyId),
        ),
      );
    }
  }

  return {
    query,
    matchCount: matches.length,
    autoMerged: false,
    matches,
  };
}

export function formatContactLookupAnswer(result: ContactLookupResult): string {
  if (result.matchCount === 0) {
    return [
      'No matching Professional Contact Intelligence records were found for that request.',
      'Rocket did not invent a tenant, occupant, or management status.',
    ].join(' ');
  }

  const lines: string[] = [];
  if (result.matchCount > 1) {
    lines.push(
      `${result.matchCount} legitimate matches were found. Rocket did not merge these identities.`,
    );
  }

  result.matches.forEach((match, index) => {
    const title = match.party?.displayName ?? 'Unnamed related record';
    lines.push('', `Match ${index + 1}: ${title}`);
    if (match.party) {
      lines.push(`Party kind: ${match.party.partyKind}.`);
    }
    if (match.contactMethods.length > 0) {
      lines.push(
        'Contact: ' +
          match.contactMethods
            .map((method) => `${method.methodKind} ${method.valueRaw}`)
            .join('; '),
      );
    }
    for (const property of match.properties) {
      const unit = property.unitLabel ? ` unit ${property.unitLabel}` : '';
      lines.push(
        `Property: ${property.addressNormalized}${unit}. Management status: ${property.managementStatus} (not assumed).`,
      );
    }
    const writeRels = (label: string, rows: readonly ContactRelationshipView[]) => {
      if (rows.length === 0) return;
      lines.push(label);
      for (const row of rows) {
        const occupancy =
          row.occupancyClaim === 'operationally_confirmed'
            ? 'operationally confirmed'
            : row.occupancyClaim === 'contractual_only'
              ? 'contractual only; current occupancy is not confirmed'
              : 'occupancy unknown';
        lines.push(
          `- ${row.role} (${row.temporalStatus}; ${occupancy}; contractual ${row.contractualVerification}; operational ${row.operationalVerification})`,
        );
        if (row.completionDate || row.termStart || row.termEnd || row.termType) {
          lines.push(
            `  Dates: completion ${row.completionDate ?? 'unknown'}, term ${row.termStart ?? 'unknown'} to ${row.termEnd ?? 'unknown'} (${row.termType ?? 'unknown'}). An expired fixed term is not treated as termination.`,
          );
        }
        if (row.agreement) {
          const drive = row.agreement.driveFileId ? ` Drive file ${row.agreement.driveFileId}` : '';
          lines.push(
            `  Agreement: ${row.agreement.documentType}; audit trail ${row.agreement.auditTrailStatus}; SHA-256 ${row.agreement.sha256}.${drive}`,
          );
        }
      }
    };
    writeRels('Most recent contractual relationships:', match.currentContractualRelationships);
    writeRels('Historical relationships:', match.historicalRelationships);
    lines.push(`Verification: ${match.verificationStatus}.`);
    for (const note of match.uncertainties) {
      lines.push(`Uncertainty: ${note}`);
    }
  });

  return lines.join('\n').trim();
}
