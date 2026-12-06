import { describe, expect, it } from 'vitest';
import { PersistenceError } from '../src/errors/persistence-errors.js';
import {
  countCoreRequestsInWindow,
  createCoreRequest,
  createCoreUsageRecords,
  getCoreRequest,
  listCoreRequests,
  markCoreRequestStatus,
} from '../src/core/core-repository.js';
import { createTestDatabase } from '../src/testing.js';

describe('Core persistence on PGlite', () => {
  it('creates one request for a repeated idempotency key and hides it from another organization', async () => {
    const db = await createTestDatabase();
    try {
      const first = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-page-read v1; target abc',
        workflowId: 'synthetic-page-read',
        workflowVersion: '1',
        idempotencyKey: 'tap-repeat-01',
      });
      const second = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-page-read v1; target abc',
        workflowId: 'synthetic-page-read',
        workflowVersion: '1',
        idempotencyKey: 'tap-repeat-01',
      });
      expect(first.created).toBe(true);
      expect(second.created).toBe(false);
      expect(second.record.id).toBe(first.record.id);
      const count = await db.prisma.coreRequest.count({ where: { organizationId: 'org-a' } });
      expect(count).toBe(1);

      await expect(getCoreRequest(db.prisma, 'org-b', first.record.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      await expect(
        createCoreRequest(db.prisma, {
          organizationId: 'org-a',
          actorId: 'owner-a',
          source: 'owner',
          derivedDescription: 'report v1; from a; to b',
          workflowId: 'report',
          workflowVersion: '1',
          idempotencyKey: 'tap-repeat-01',
        }),
      ).rejects.toBeInstanceOf(PersistenceError);
    } finally {
      await db.close();
    }
  });

  it('stores unavailable measurements as null and lists history inside the organization', async () => {
    const db = await createTestDatabase();
    try {
      const request = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-page-read v1; target def',
        workflowId: 'synthetic-page-read',
        workflowVersion: '1',
        idempotencyKey: 'tap-usage-0001',
      });
      const [tokens] = await createCoreUsageRecords(db.prisma, [
        {
          executionId: 'cx_test',
          organizationId: 'org-a',
          kind: 'tokens',
          quantity: null,
          unit: 'token',
          costAmount: null,
          currency: null,
          pricingVersion: null,
          measurementClass: 'unavailable',
        },
      ]);
      expect(tokens?.quantity).toBeNull();
      expect(tokens?.costAmount).toBeNull();
      const page = await listCoreRequests(db.prisma, 'org-a', { limit: 10 });
      expect(page.items.map((item) => item.id)).toContain(request.record.id);
      const from = new Date(Date.now() - 60_000);
      const to = new Date(Date.now() + 60_000);
      expect(await countCoreRequestsInWindow(db.prisma, 'org-a', from, to)).toBe(1);
      expect(await countCoreRequestsInWindow(db.prisma, 'org-b', from, to)).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('changes status only when the current status matches the guard', async () => {
    const db = await createTestDatabase();
    try {
      const pending = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-page-read v1; target guard',
        workflowId: 'synthetic-page-read',
        workflowVersion: '1',
        idempotencyKey: 'guard-pending',
      });
      const skipped = await markCoreRequestStatus(
        db.prisma,
        'org-a',
        pending.record.id,
        'outcome_uncertain',
        { onlyIfCurrentStatus: 'running' },
      );
      expect(skipped.status).toBe('pending');

      const running = await markCoreRequestStatus(db.prisma, 'org-a', pending.record.id, 'running');
      expect(running.status).toBe('running');
      const applied = await markCoreRequestStatus(
        db.prisma,
        'org-a',
        pending.record.id,
        'outcome_uncertain',
        { onlyIfCurrentStatus: 'running' },
      );
      expect(applied.status).toBe('outcome_uncertain');

      const cancelledRequest = await createCoreRequest(db.prisma, {
        organizationId: 'org-a',
        actorId: 'owner-a',
        source: 'owner',
        derivedDescription: 'synthetic-page-read v1; target guard-cancel',
        workflowId: 'synthetic-page-read',
        workflowVersion: '1',
        idempotencyKey: 'guard-cancel',
      });
      const cancelled = await markCoreRequestStatus(
        db.prisma,
        'org-a',
        cancelledRequest.record.id,
        'cancelled',
      );
      expect(cancelled.status).toBe('cancelled');
      const stayed = await markCoreRequestStatus(
        db.prisma,
        'org-a',
        cancelledRequest.record.id,
        'outcome_uncertain',
        { onlyIfCurrentStatus: 'running' },
      );
      expect(stayed.status).toBe('cancelled');

      await expect(
        markCoreRequestStatus(db.prisma, 'org-a', 'missing-request', 'outcome_uncertain', {
          onlyIfCurrentStatus: 'running',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        markCoreRequestStatus(db.prisma, 'org-b', pending.record.id, 'failed', {
          onlyIfCurrentStatus: 'outcome_uncertain',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect((await getCoreRequest(db.prisma, 'org-a', pending.record.id)).status).toBe(
        'outcome_uncertain',
      );
    } finally {
      await db.close();
    }
  });
});
