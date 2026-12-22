import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveContactLookup, parseContactLookupQuery } from '@aicaa/rocket-core';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import {
  ingestContactIntelligenceBatch,
  loadContactIntelligenceSnapshot,
  readContactIngestCursor,
} from '../src/index.js';

const ORG = 'org_ci_synth';
const SHA = 'c'.repeat(64);
const SHA_DUP = 'c'.repeat(64);

const batch = {
  organizationId: ORG,
  provider: 'synthetic-fixture',
  cursorKey: 'row-2',
  parties: [
    {
      ingestKey: 'party-alex',
      displayName: 'Alex Example',
      partyKind: 'person' as const,
      emails: ['alex.example@example.test'],
      phones: ['604-555-0100'],
    },
    {
      ingestKey: 'party-alex-2',
      displayName: 'Alex Example',
      partyKind: 'person' as const,
      emails: ['alex.other@example.test'],
    },
    {
      ingestKey: 'party-jordan',
      displayName: 'Jordan Sample',
      partyKind: 'person' as const,
      emails: ['jordan.sample@example.test'],
    },
  ],
  properties: [
    {
      address: '12-100 Example Street',
      unitLabel: '12',
      operationalStatus: 'awaiting_buildium',
    },
  ],
  documents: [
    {
      sha256: SHA,
      sourceSystem: 'drive',
      driveFileId: 'drive_synth_tenancy',
      documentType: 'tenancy_agreement',
      completionDate: '2024-01-15',
      termStart: '2024-02-01',
      termEnd: '2025-01-31',
      termType: 'fixed',
      auditTrailStatus: 'present',
    },
    {
      sha256: SHA_DUP,
      sourceSystem: 'drive',
      driveFileId: 'drive_synth_tenancy_copy',
      documentType: 'tenancy_agreement',
      isDuplicateIgnored: true,
    },
  ],
  relationships: [
    {
      ingestKey: 'rel-alex-current',
      partyIngestKey: 'party-alex',
      propertyAddress: '12-100 Example Street',
      unitLabel: '12',
      documentSha256: SHA,
      relationshipRole: 'tenant',
      temporalStatus: 'current' as const,
      contractualVerification: 'pdf_verified_contractual',
      operationalVerification: 'awaiting_buildium',
      completionDate: '2024-01-15',
      termStart: '2024-02-01',
      termEnd: '2025-01-31',
      termType: 'fixed',
      isLatestContractual: true,
    },
    {
      ingestKey: 'rel-jordan-hist',
      partyIngestKey: 'party-jordan',
      propertyAddress: '12-100 Example Street',
      unitLabel: '12',
      relationshipRole: 'tenant',
      temporalStatus: 'historical' as const,
      contractualVerification: 'pdf_verified_contractual',
      operationalVerification: 'historical',
      isLatestContractual: false,
    },
  ],
  evidence: [
    {
      entityType: 'relationship',
      entityIngestKey: 'rel-alex-current',
      fieldName: 'term_end',
      observedValue: '2025-01-31',
      sourceSystem: 'drive',
      sourceRef: 'drive_synth_tenancy',
      documentSha256: SHA,
      verificationStatus: 'pdf_verified_contractual',
    },
  ],
};

describe('contact intelligence persistence', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await db.close();
  });

  it('enables RLS on every new table and leaves recipients unchanged', async () => {
    const tables = [
      'ci_party',
      'ci_contact_method',
      'ci_property',
      'ci_unit',
      'ci_external_identity',
      'ci_document',
      'ci_relationship',
      'ci_field_evidence',
      'ci_conflict',
      'ci_ingest_run',
    ];
    for (const table of tables) {
      const rls = await db.prisma.$queryRawUnsafe<Array<{ relrowsecurity: boolean }>>(
        `SELECT relrowsecurity FROM pg_class WHERE relname = $1`,
        table,
      );
      expect(rls[0]?.relrowsecurity).toBe(true);
    }
    const recipientCols = await db.prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'recipients'`,
    );
    expect(recipientCols.some((col) => col.column_name === 'email_normalized')).toBe(true);
  });

  it('ingests representative synthetic records idempotently and ignores duplicate documents', async () => {
    const first = await ingestContactIntelligenceBatch(db.prisma, batch);
    const second = await ingestContactIntelligenceBatch(db.prisma, batch);
    expect(first.documentsIgnoredAsDuplicate).toBe(1);
    expect(second.partiesUpserted).toBe(3);
    expect(await db.prisma.ciParty.count({ where: { organizationId: ORG } })).toBe(3);
    expect(await db.prisma.ciDocument.count({ where: { organizationId: ORG } })).toBe(2);
    expect(
      await db.prisma.ciDocument.count({
        where: { organizationId: ORG, isDuplicateIgnored: false },
      }),
    ).toBe(1);
    expect(await db.prisma.ciRelationship.count({ where: { organizationId: ORG } })).toBe(2);
    expect(await readContactIngestCursor(db.prisma, ORG, 'synthetic-fixture')).toBe('row-2');
  });

  it('looks up ingested rows without merging same-name parties', async () => {
    await ingestContactIntelligenceBatch(db.prisma, batch);
    const snapshot = await loadContactIntelligenceSnapshot(db.prisma, ORG);
    const emailQuery = parseContactLookupQuery(
      'Look up alex.example@example.test and pull their agreement',
    );
    const emailResult = resolveContactLookup(snapshot, emailQuery!);
    expect(emailResult.matchCount).toBe(1);
    expect(emailResult.matches[0]?.currentContractualRelationships[0]?.occupancyClaim).toBe(
      'contractual_only',
    );

    const nameQuery = parseContactLookupQuery('Look up Alex Example');
    const nameResult = resolveContactLookup(snapshot, nameQuery!);
    expect(nameResult.matchCount).toBe(2);
    expect(nameResult.autoMerged).toBe(false);

    const addressQuery = parseContactLookupQuery('Who is the tenant at 12-100 Example Street?');
    const addressResult = resolveContactLookup(snapshot, addressQuery!);
    expect(addressResult.matchCount).toBeGreaterThanOrEqual(2);
    expect(addressResult.matches.some((match) => match.historicalRelationships.length > 0)).toBe(
      true,
    );
  });
});
