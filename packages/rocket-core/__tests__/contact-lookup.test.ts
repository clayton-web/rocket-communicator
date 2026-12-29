import { describe, expect, it } from 'vitest';
import {
  formatContactLookupAnswer,
  normalizeEmail,
  normalizePersonName,
  normalizePhone,
  normalizePropertyAddress,
  parseContactLookupQuery,
  resolveContactLookup,
  validateContactIngestDocument,
  type ContactIntelligenceSnapshot,
} from '../src/index.js';

const snapshot: ContactIntelligenceSnapshot = {
  parties: [
    {
      id: 'party_alex',
      partyKind: 'person',
      displayName: 'Alex Example',
      nameNormalized: 'alex example',
    },
    {
      id: 'party_alex_other',
      partyKind: 'person',
      displayName: 'Alex Example',
      nameNormalized: 'alex example',
    },
    {
      id: 'party_jordan',
      partyKind: 'person',
      displayName: 'Jordan Sample',
      nameNormalized: 'jordan sample',
    },
    {
      id: 'party_owner',
      partyKind: 'organization',
      displayName: 'Example Holdings Ltd',
      nameNormalized: 'example holdings ltd',
    },
  ],
  methods: [
    {
      id: 'm1',
      partyId: 'party_alex',
      methodKind: 'email',
      valueRaw: 'Alex.Example@example.test',
      valueNormalized: 'alex.example@example.test',
    },
    {
      id: 'm2',
      partyId: 'party_alex',
      methodKind: 'phone',
      valueRaw: '604-555-0100',
      valueNormalized: '+16045550100',
    },
    {
      id: 'm3',
      partyId: 'party_alex_other',
      methodKind: 'email',
      valueRaw: 'alex.other@example.test',
      valueNormalized: 'alex.other@example.test',
    },
    {
      id: 'm4',
      partyId: 'party_jordan',
      methodKind: 'email',
      valueRaw: 'jordan.sample@example.test',
      valueNormalized: 'jordan.sample@example.test',
    },
  ],
  properties: [
    {
      id: 'prop_example',
      canonicalKey: '12-100-example-st',
      addressNormalized: '12 100 example st',
      civicNumber: '100',
      streetName: 'example',
      streetSuffix: 'st',
      city: 'vancouver',
      operationalStatus: 'awaiting_buildium',
    },
    {
      id: 'prop_discovered',
      canonicalKey: '200-sample-ave',
      addressNormalized: '200 sample ave',
      civicNumber: '200',
      streetName: 'sample',
      streetSuffix: 'ave',
      city: null,
      operationalStatus: 'unknown',
    },
  ],
  units: [
    {
      id: 'unit_12',
      propertyId: 'prop_example',
      unitKey: '12',
      unitLabel: '12',
      operationalOccupancyStatus: 'unknown',
    },
    {
      id: 'unit_200',
      propertyId: 'prop_discovered',
      unitKey: 'main',
      unitLabel: 'main',
      operationalOccupancyStatus: 'unknown',
    },
  ],
  documents: [
    {
      id: 'doc_tenancy',
      sha256: 'a'.repeat(64),
      driveFileId: 'drive_synth_tenancy',
      driveLink: 'https://drive.example.test/drive_synth_tenancy',
      dropboxSignRequestId: null,
      documentType: 'tenancy_agreement',
      completionDate: '2024-01-15',
      effectiveDate: '2024-02-01',
      termStart: '2024-02-01',
      termEnd: '2025-01-31',
      termType: 'fixed',
      auditTrailStatus: 'present',
      isDuplicateIgnored: false,
    },
    {
      id: 'doc_dup',
      sha256: 'a'.repeat(64),
      driveFileId: 'drive_synth_tenancy_copy',
      driveLink: null,
      dropboxSignRequestId: null,
      documentType: 'tenancy_agreement',
      completionDate: '2024-01-15',
      effectiveDate: '2024-02-01',
      termStart: '2024-02-01',
      termEnd: '2025-01-31',
      termType: 'fixed',
      auditTrailStatus: 'present',
      isDuplicateIgnored: true,
    },
    {
      id: 'doc_old',
      sha256: 'b'.repeat(64),
      driveFileId: 'drive_synth_old',
      driveLink: null,
      dropboxSignRequestId: null,
      documentType: 'tenancy_agreement',
      completionDate: '2022-06-01',
      effectiveDate: '2022-07-01',
      termStart: '2022-07-01',
      termEnd: '2023-06-30',
      termType: 'fixed',
      auditTrailStatus: 'present',
      isDuplicateIgnored: false,
    },
  ],
  relationships: [
    {
      id: 'rel_alex_current',
      partyId: 'party_alex',
      propertyId: 'prop_example',
      unitId: 'unit_12',
      documentId: 'doc_tenancy',
      relationshipRole: 'tenant',
      temporalStatus: 'current',
      contractualVerification: 'pdf_verified_contractual',
      operationalVerification: 'awaiting_buildium',
      completionDate: '2024-01-15',
      termStart: '2024-02-01',
      termEnd: '2025-01-31',
      termType: 'fixed',
      isLatestContractual: true,
    },
    {
      id: 'rel_jordan_hist',
      partyId: 'party_jordan',
      propertyId: 'prop_example',
      unitId: 'unit_12',
      documentId: 'doc_old',
      relationshipRole: 'tenant',
      temporalStatus: 'historical',
      contractualVerification: 'pdf_verified_contractual',
      operationalVerification: 'historical',
      completionDate: '2022-06-01',
      termStart: '2022-07-01',
      termEnd: '2023-06-30',
      termType: 'fixed',
      isLatestContractual: false,
    },
    {
      id: 'rel_owner',
      partyId: 'party_owner',
      propertyId: 'prop_example',
      unitId: 'unit_12',
      documentId: null,
      relationshipRole: 'landlord',
      temporalStatus: 'current',
      contractualVerification: 'pdf_verified_contractual',
      operationalVerification: 'awaiting_buildium',
      completionDate: '2023-03-01',
      termStart: '2023-03-01',
      termEnd: null,
      termType: 'month_to_month',
      isLatestContractual: true,
    },
    {
      id: 'rel_discovered',
      partyId: 'party_jordan',
      propertyId: 'prop_discovered',
      unitId: 'unit_200',
      documentId: null,
      relationshipRole: 'tenant',
      temporalStatus: 'current',
      contractualVerification: 'unverified',
      operationalVerification: 'awaiting_buildium',
      completionDate: null,
      termStart: null,
      termEnd: null,
      termType: null,
      isLatestContractual: true,
    },
  ],
  evidence: [
    {
      entityType: 'relationship',
      entityId: 'rel_alex_current',
      fieldName: 'term_end',
      verificationStatus: 'pdf_verified_contractual',
      sourceSystem: 'drive',
      sourceRef: 'drive_synth_tenancy',
    },
  ],
  conflicts: [
    {
      entityType: 'party',
      entityId: 'party_alex_other',
      fieldName: 'display_name',
      status: 'open',
      summary: 'Two Alex Example records share a display name and were not merged.',
    },
  ],
};

describe('contact intelligence normalization', () => {
  it('normalizes names, emails, phones, and unit addresses', () => {
    expect(normalizePersonName('  Alex  Example ')).toBe('alex example');
    expect(normalizeEmail(' Alex.Example@Example.TEST ')).toBe('alex.example@example.test');
    expect(normalizePhone('604-555-0100')).toEqual({
      digits: '6045550100',
      tenDigit: '6045550100',
      e164: '+16045550100',
    });
    expect(normalizePropertyAddress('12-100 Example Street, Vancouver BC')).toMatchObject({
      unitKey: '12',
      civicNumber: '100',
      streetName: 'example',
      streetSuffix: 'st',
      canonicalKey: '12-100-example-st',
    });
  });
});

describe('contact intelligence lookup', () => {
  it('returns a single email match with contractual dates and agreement references', () => {
    const query = parseContactLookupQuery(
      'Look up alex.example@example.test and pull their agreement',
    );
    expect(query?.email).toBe('alex.example@example.test');
    const result = resolveContactLookup(snapshot, query!);
    expect(result.matchCount).toBe(1);
    expect(result.autoMerged).toBe(false);
    const match = result.matches[0];
    expect(match?.party?.id).toBe('party_alex');
    expect(match?.currentContractualRelationships[0]?.agreement?.driveFileId).toBe(
      'drive_synth_tenancy',
    );
    expect(match?.currentContractualRelationships[0]?.termEnd).toBe('2025-01-31');
    expect(match?.currentContractualRelationships[0]?.occupancyClaim).toBe('contractual_only');
    expect(match?.currentContractualRelationships[0]?.expiredFixedTermTreatedAsEnded).toBe(false);
  });

  it('keeps two same-name parties as separate matches', () => {
    const query = parseContactLookupQuery('Look up Alex Example');
    const result = resolveContactLookup(snapshot, query!);
    expect(result.matchCount).toBe(2);
    expect(result.matches.map((match) => match.party?.id).sort()).toEqual([
      'party_alex',
      'party_alex_other',
    ]);
    const answer = formatContactLookupAnswer(result);
    expect(answer).toContain('did not merge');
  });

  it('finds the contractual tenant at an address and separates historical relationships', () => {
    const query = parseContactLookupQuery('Who is the tenant at 12-100 Example Street?');
    expect(query?.kinds).toContain('address');
    const result = resolveContactLookup(snapshot, query!);
    const alex = result.matches.find((match) => match.party?.id === 'party_alex');
    const jordan = result.matches.find((match) => match.party?.id === 'party_jordan');
    expect(alex?.currentContractualRelationships[0]?.role).toBe('tenant');
    expect(jordan?.historicalRelationships[0]?.role).toBe('tenant');
    expect(alex?.properties[0]?.managementStatus).toBe('awaiting_buildium');
    expect(alex?.properties[0]?.assumedUnderManagement).toBe(false);
  });

  it('does not treat a discovered property as under management', () => {
    const query = parseContactLookupQuery('Look up Jordan Sample');
    const result = resolveContactLookup(snapshot, query!);
    const discovered = result.matches[0]?.properties.find(
      (property) => property.propertyId === 'prop_discovered',
    );
    expect(discovered?.managementStatus).toBe('unknown');
    expect(discovered?.assumedUnderManagement).toBe(false);
    expect(result.matches[0]?.uncertainties.join(' ')).toContain('not assumed to remain under');
  });

  it('matches a 10-digit phone and ignores ordinary conversation', () => {
    const query = parseContactLookupQuery('Look up 604-555-0100');
    const result = resolveContactLookup(snapshot, query!);
    expect(result.matches[0]?.party?.id).toBe('party_alex');
    expect(parseContactLookupQuery('What is the weather in Vancouver?')).toBeNull();
    expect(parseContactLookupQuery('Find rental comps for a synthetic studio')).toBeNull();
    expect(parseContactLookupQuery('Send the signing link to the synthetic tenant')).toBeNull();
  });

  it('validates synthetic ingest documents and rejects a bad hash', () => {
    expect(
      validateContactIngestDocument({
        sha256: 'a'.repeat(64),
        documentType: 'tenancy_agreement',
      }).ok,
    ).toBe(true);
    expect(
      validateContactIngestDocument({ sha256: 'nope', documentType: 'tenancy_agreement' }).ok,
    ).toBe(false);
  });
});
