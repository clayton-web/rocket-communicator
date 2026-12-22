import { describe, expect, it } from 'vitest';
import {
  createKnowledgeEntry,
  findKnowledgeByProposalId,
  listKnowledgeBySourceRequest,
  listKnowledgeForOwner,
  updateKnowledgeStatus,
} from '../src/core/knowledge-repository.js';
import { createTestDatabase } from '../src/testing.js';

describe('Core knowledge persistence on PGlite', () => {
  it('stores owner-scoped entries and hides them from another owner or organization', async () => {
    const db = await createTestDatabase();
    try {
      const saved = await createKnowledgeEntry(db.prisma, {
        organizationId: 'org-a',
        ownerId: 'owner-a',
        collection: 'rental-services',
        userScope: 'professional',
        kind: 'standing_instruction',
        status: 'active',
        authorization: 'explicit_standing',
        body: 'Put the monthly rent first in public rental ads.',
        keywords: 'ad, ads, rental, rent',
        topic: 'rental-services:ad-format',
        fingerprint: 'a'.repeat(64),
        sourceRequestId: 'cr_synth_1',
        revision: 1,
      });
      expect(saved.id.startsWith('ke_')).toBe(true);
      expect(await listKnowledgeForOwner(db.prisma, 'org-a', 'owner-a', 'active')).toHaveLength(1);
      expect(await listKnowledgeForOwner(db.prisma, 'org-a', 'owner-b', 'active')).toHaveLength(0);
      expect(
        await listKnowledgeBySourceRequest(db.prisma, 'org-a', 'owner-a', 'cr_synth_1'),
      ).toHaveLength(1);
      expect(
        await listKnowledgeBySourceRequest(db.prisma, 'org-a', 'owner-b', 'cr_synth_1'),
      ).toHaveLength(0);
      expect(await listKnowledgeForOwner(db.prisma, 'org-b', 'owner-a', 'active')).toHaveLength(0);

      const proposal = await createKnowledgeEntry(db.prisma, {
        organizationId: 'org-a',
        ownerId: 'owner-a',
        collection: 'rental-services',
        userScope: 'professional',
        kind: 'proposal',
        status: 'proposed',
        authorization: 'unconfirmed',
        body: 'Put availability right after the rent in public rental ads.',
        keywords: 'ad, ads, availability, rent',
        topic: 'rental-services:ad-format',
        fingerprint: 'b'.repeat(64),
        sourceRequestId: 'cr_synth_2',
        revision: 1,
      });
      expect(proposal.proposalId).toBe(proposal.id);
      const found = await findKnowledgeByProposalId(
        db.prisma,
        'org-a',
        'owner-a',
        proposal.proposalId ?? '',
      );
      expect(found?.status).toBe('proposed');
      expect(
        await findKnowledgeByProposalId(db.prisma, 'org-a', 'owner-b', proposal.proposalId ?? ''),
      ).toBeNull();

      await updateKnowledgeStatus(db.prisma, 'org-a', 'owner-a', saved.id, 'retracted', {
        retractedAt: new Date(),
      });
      expect(await listKnowledgeForOwner(db.prisma, 'org-a', 'owner-a', 'active')).toHaveLength(0);
    } finally {
      await db.close();
    }
  });
});
