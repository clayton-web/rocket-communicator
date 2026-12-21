/**
 * core_mark_expired_attachments / core_mark_attachment_object_removed (local only).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCoreRequest } from '../src/core/core-repository.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

const DAY = 86_400_000;
const ORG = 'org_att_ret';

describe('core attachment retention functions', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await db.close();
  });

  async function request(key: string, ageDays: number) {
    const created = await createCoreRequest(db.prisma, {
      organizationId: ORG,
      actorId: 'owner',
      source: 'owner',
      derivedDescription: 'step6.readonly v1; ask 00; chars 4',
      workflowId: 'step6.readonly',
      workflowVersion: '1',
      idempotencyKey: key,
    });
    await db.prisma.coreRequest.update({
      where: { id: created.record.id },
      data: { createdAt: new Date(Date.now() - ageDays * DAY) },
    });
    return created.record.id;
  }

  async function attachment(n: number, requestId: string | null, ageHours = 1) {
    const id = 'att_' + n.toString(16).padStart(32, '0');
    await db.prisma.coreAttachment.create({
      data: {
        id,
        organizationId: ORG,
        actorId: 'owner',
        requestId,
        attachedAt: requestId ? new Date() : null,
        origin: 'owner_upload',
        kind: 'image',
        contentType: 'image/jpeg',
        byteSize: 12,
        sha256: 'a'.repeat(64),
        fileName: 'synthetic.jpg',
        storageKey: 'core/' + ORG + '/owner/' + id,
        createdAt: new Date(Date.now() - ageHours * 3_600_000),
      },
    });
    return id;
  }

  it('marks expired attachments, keeps held ones, and records object removal once', async () => {
    const oldReq = await request('ret-old-000001', 91);
    const heldReq = await request('ret-held-00001', 95);
    const newReq = await request('ret-new-000001', 2);
    const old = await attachment(1, oldReq);
    const held = await attachment(2, heldReq);
    const recent = await attachment(3, newReq);
    const unsentOld = await attachment(4, null, 25);
    const unsentNew = await attachment(5, null, 1);
    await db.prisma.$executeRawUnsafe(
      "SELECT \"core_place_retention_hold\"($1::varchar, $2::varchar, 'professional'::varchar, 'test'::varchar)",
      ORG,
      heldReq,
    );
    const run = await db.prisma.$queryRawUnsafe<Array<{ attachments_purged: number }>>(
      'SELECT "attachments_purged" FROM "core_mark_expired_attachments"($1::varchar, \'test\'::varchar, 500)',
      ORG,
    );
    expect(Number(run[0]?.attachments_purged)).toBe(2);
    const purged = async (id: string) =>
      (await db.prisma.coreAttachment.findUniqueOrThrow({ where: { id } })).purgedAt !== null;
    expect([await purged(old), await purged(unsentOld)]).toEqual([true, true]);
    expect([await purged(held), await purged(recent), await purged(unsentNew)]).toEqual([
      false,
      false,
      false,
    ]);
    const mark = async (id: string) =>
      (
        await db.prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(
          'SELECT "core_mark_attachment_object_removed"($1::varchar, $2::varchar) AS ok',
          ORG,
          id,
        )
      )[0]?.ok;
    expect(await mark(old)).toBe(true);
    expect(await mark(old)).toBe(false);
    expect(await mark(recent)).toBe(false);
  });

  it('revokes EXECUTE from PUBLIC', async () => {
    const rows = await db.prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(
      "SELECT has_function_privilege('public', p.oid, 'EXECUTE') AS ok FROM pg_proc p WHERE p.proname = 'core_mark_expired_attachments'",
    );
    expect(rows[0]?.ok).toBe(false);
  });
});
