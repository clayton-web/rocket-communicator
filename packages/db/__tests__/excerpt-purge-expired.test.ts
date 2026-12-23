import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrUpdatePendingCommunicationAccount,
  persistConnectedCommunicationAccount,
  persistGmailHistoryPageTransaction,
  purgeExpiredTemporaryCommunicationExcerpts,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/client/create-test-database.js';

const org = 'org_excerpt_purge';
const accountId = 'acct_excerpt_purge';
const syncedAt = '2026-12-01T21:50:00.000Z';
const purgeAt = '2026-12-08T21:50:00.000Z';

describe('purgeExpiredTemporaryCommunicationExcerpts', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
    await createOrUpdatePendingCommunicationAccount(db.prisma, {
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-excerpt-purge',
    });
    await persistConnectedCommunicationAccount(db.prisma, {
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-excerpt-purge',
      connectedAt: syncedAt,
      historyId: 'hist_purge',
    });
    await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_purge',
      historyIdAfter: 'hist_purge_2',
      ingestRunId: 'run_excerpt_purge',
      syncedAt,
      messages: [
        {
          eventId: 'cevt_expired' as never,
          providerMessageId: 'msg_expired',
          providerThreadId: 'thread_expired',
          internalDate: syncedAt,
          receivedAt: syncedAt,
          fromAddress: 'sender@example.com',
          toAddresses: ['owner@example.com'],
          subject: 'Expired',
          snippet: 'old',
          labelIds: ['INBOX'],
          hasAttachments: false,
          attachmentMetadata: [],
          excerptId: 'tcex_expired' as never,
          excerptContent: 'expired excerpt body',
          excerptPurgeAt: purgeAt,
        },
        {
          eventId: 'cevt_fresh' as never,
          providerMessageId: 'msg_fresh',
          providerThreadId: 'thread_fresh',
          internalDate: syncedAt,
          receivedAt: syncedAt,
          fromAddress: 'sender@example.com',
          toAddresses: ['owner@example.com'],
          subject: 'Fresh',
          snippet: 'new',
          labelIds: ['INBOX'],
          hasAttachments: false,
          attachmentMetadata: [],
          excerptId: 'tcex_fresh' as never,
          excerptContent: 'fresh excerpt body',
          excerptPurgeAt: '2026-12-30T00:00:00.000Z',
        },
        {
          eventId: 'cevt_held' as never,
          providerMessageId: 'msg_held',
          providerThreadId: 'thread_held',
          internalDate: syncedAt,
          receivedAt: syncedAt,
          fromAddress: 'sender@example.com',
          toAddresses: ['owner@example.com'],
          subject: 'Held',
          snippet: 'held',
          labelIds: ['INBOX'],
          hasAttachments: false,
          attachmentMetadata: [],
          excerptId: 'tcex_held' as never,
          excerptContent: 'workflow-held excerpt body',
          excerptPurgeAt: purgeAt,
        },
      ],
    });
  });

  afterAll(async () => {
    await db.close();
  });

  it('purges only excerpts whose concrete purgeAt has passed', async () => {
    const before = await purgeExpiredTemporaryCommunicationExcerpts(db.prisma, {
      now: '2026-12-08T21:49:59.000Z',
    });
    expect(before.purged).toBe(0);

    await db.prisma.temporaryCommunicationExcerpt.update({
      where: { id: 'tcex_held' },
      data: { purgeAt: new Date('2027-01-07T21:50:00.000Z') },
    });

    const result = await purgeExpiredTemporaryCommunicationExcerpts(db.prisma, {
      now: '2026-12-22T00:00:00.000Z',
    });
    expect(result.purged).toBe(1);

    const expired = await db.prisma.temporaryCommunicationExcerpt.findUnique({
      where: { id: 'tcex_expired' },
    });
    expect(expired?.content).toBe('');
    expect(expired?.byteLength).toBe(0);
    expect(expired?.purgedAt).not.toBeNull();

    const fresh = await db.prisma.temporaryCommunicationExcerpt.findUnique({
      where: { id: 'tcex_fresh' },
    });
    expect(fresh?.content).toBe('fresh excerpt body');
    expect(fresh?.purgedAt).toBeNull();

    const held = await db.prisma.temporaryCommunicationExcerpt.findUnique({
      where: { id: 'tcex_held' },
    });
    expect(held?.content).toBe('workflow-held excerpt body');
    expect(held?.purgedAt).toBeNull();
    expect(held?.purgeAt.toISOString()).toBe('2027-01-07T21:50:00.000Z');

    const again = await purgeExpiredTemporaryCommunicationExcerpts(db.prisma, {
      now: '2026-12-22T00:00:00.000Z',
    });
    expect(again.purged).toBe(0);
  });
});
