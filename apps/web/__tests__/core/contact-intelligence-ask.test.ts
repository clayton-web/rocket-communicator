// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbRuntime from '@aicaa/db/runtime';
import * as dbIndex from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { ingestContactIntelligenceBatch } from '@aicaa/db';

vi.mock('@/lib/auth/require-owner', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth/require-owner';
import { setCoreIndexForTests } from '@/lib/core/core-db';
import { POST as turn } from '@/app/api/v1/core/turns/route';
import { resetDbClientForTests, setDbForTests } from '@/lib/db/server';
import { resetDbRuntimeForTests, setDbRuntimeForTests } from '@/lib/db/runtime-db';

const owner = {
  ownerId: 'owner-ci',
  organizationId: 'org_ci_ask',
  role: 'owner' as const,
  displayName: 'Owner',
};

function post(body: unknown): Request {
  return new Request('http://127.0.0.1/api/v1/core/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('contact intelligence ask turns', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
    setDbForTests(db.prisma);
    setDbRuntimeForTests(dbRuntime as never);
    setCoreIndexForTests(dbIndex);
    vi.mocked(requireOwnerSession).mockReset();
    vi.mocked(requireOwnerSession).mockResolvedValue(owner);
    process.env.CORE_ENABLED = 'true';
    await ingestContactIntelligenceBatch(db.prisma, {
      organizationId: owner.organizationId,
      provider: 'synthetic-fixture',
      cursorKey: 'done',
      parties: [
        {
          ingestKey: 'party-alex',
          displayName: 'Alex Example',
          partyKind: 'person',
          emails: ['alex.example@example.test'],
          phones: ['604-555-0100'],
        },
      ],
      properties: [{ address: '12-100 Example Street', unitLabel: '12' }],
      documents: [
        {
          sha256: 'd'.repeat(64),
          sourceSystem: 'drive',
          driveFileId: 'drive_synth_ask',
          documentType: 'tenancy_agreement',
          completionDate: '2024-01-15',
          termStart: '2024-02-01',
          termEnd: '2025-01-31',
          termType: 'fixed',
          auditTrailStatus: 'present',
        },
      ],
      relationships: [
        {
          ingestKey: 'rel-alex',
          partyIngestKey: 'party-alex',
          propertyAddress: '12-100 Example Street',
          unitLabel: '12',
          documentSha256: 'd'.repeat(64),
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
      ],
    });
  });

  afterEach(async () => {
    delete process.env.CORE_ENABLED;
    setCoreIndexForTests(null);
    resetDbRuntimeForTests();
    resetDbClientForTests();
    await db.close();
  });

  it('answers a tenant-at-address ask from recorded rows without queueing the worker', async () => {
    const response = await turn(
      post({
        idempotencyKey: 'ci-ask-address',
        kind: 'ask',
        message: 'Who is the tenant at 12-100 Example Street?',
      }),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as { status: string; answer?: string };
    expect(body.status).toBe('completed');
    expect(body.answer).toContain('Alex Example');
    expect(body.answer).toContain('contractual only');
    expect(body.answer).toContain('not treated as tenancy termination');
    const queued = await db.prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM execution_task_queue WHERE organization_id = $1`,
      owner.organizationId,
    );
    expect(queued[0]?.n).toBe(0);
  });

  it('answers an email lookup and keeps ordinary asks on the worker path', async () => {
    const lookup = await turn(
      post({
        idempotencyKey: 'ci-ask-email',
        kind: 'ask',
        message: 'Look up alex.example@example.test and pull their agreement',
      }),
    );
    const lookupBody = (await lookup.json()) as { answer?: string };
    expect(lookupBody.answer).toContain('drive_synth_ask');

    const ordinary = await turn(
      post({
        idempotencyKey: 'ci-ask-ordinary',
        kind: 'ask',
        message: 'Summarize the strata minutes.',
      }),
    );
    const ordinaryBody = (await ordinary.json()) as { status: string; answer?: string };
    expect(ordinaryBody.answer).toBeUndefined();
    expect(ordinaryBody.status).toBe('running');
  });
});
