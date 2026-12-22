import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import {
  ingestContactIntelligence,
  lookupContactIntelligence,
} from '../src/contact-intelligence.js';

describe('execution-host contact intelligence handler', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await db.close();
  });

  it('returns a read-only lookup answer for a synthetic phone query', async () => {
    await ingestContactIntelligence(db.prisma, {
      organizationId: 'org_host_ci',
      provider: 'synthetic-fixture',
      parties: [
        {
          ingestKey: 'party-alex',
          displayName: 'Alex Example',
          partyKind: 'person',
          phones: ['6045550100'],
        },
      ],
    });
    const miss = await lookupContactIntelligence(
      db.prisma,
      'org_host_ci',
      'Summarize the strata minutes.',
    );
    expect(miss.matched).toBe(false);
    const hit = await lookupContactIntelligence(db.prisma, 'org_host_ci', 'Look up 604-555-0100');
    expect(hit.matched).toBe(true);
    expect(hit.answer).toContain('Alex Example');
  });
});
