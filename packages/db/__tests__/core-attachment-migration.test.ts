/**
 * core_attachment (pt23u item 2): additive table, metadata only, deny-by-default.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const row = {
  id: 'att_00000000000000000000000000000001',
  organizationId: 'org_att',
  actorId: 'owner',
  origin: 'owner_upload',
  kind: 'image',
  contentType: 'image/jpeg',
  byteSize: 12,
  sha256: 'a'.repeat(64),
  fileName: 'synthetic.jpg',
  storageKey: 'core/org_att/owner/att_00000000000000000000000000000001',
};

describe('core_attachment migration', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await db.close();
  });

  it('stores metadata and enforces its checks', async () => {
    await db.prisma.coreAttachment.create({ data: row });
    const bad = [
      { origin: 'scraped' },
      { kind: 'video' },
      { contentType: 'image/svg+xml' },
      { byteSize: 0 },
      { sha256: 'Z'.repeat(64) },
      { requestId: 'cr_1' },
    ];
    for (const [index, change] of bad.entries()) {
      await expect(
        db.prisma.coreAttachment.create({
          data: { ...row, id: `att_bad_${index}`, storageKey: `k${index}`, ...change },
        }),
      ).rejects.toThrow();
    }
    await expect(
      db.prisma.coreAttachment.create({ data: { ...row, id: 'att_dup' } }),
    ).rejects.toThrow();
    await db.prisma.coreAttachment.create({
      data: {
        ...row,
        id: 'att_sent',
        storageKey: 'k_sent',
        requestId: 'cr_1',
        attachedAt: new Date(),
      },
    });
  });

  it('has row level security on and no grant to PUBLIC', async () => {
    const rls = await db.prisma.$queryRawUnsafe<Array<{ relrowsecurity: boolean }>>(
      `SELECT relrowsecurity FROM pg_class WHERE relname = 'core_attachment'`,
    );
    expect(rls[0]?.relrowsecurity).toBe(true);
    const grants = await db.prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM information_schema.role_table_grants
       WHERE table_name = 'core_attachment' AND grantee = 'PUBLIC'`,
    );
    expect(grants[0]?.n).toBe(0);
  });
});
