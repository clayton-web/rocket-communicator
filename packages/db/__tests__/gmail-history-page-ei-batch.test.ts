/**
 * Email Intelligence history-page persistence must stay inside one interactive
 * transaction without exhausting Prisma's default 5s budget on a bounded page.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asCommunicationEventId,
  asTemporaryCommunicationExcerptId,
  MAX_GMAIL_MESSAGES_PER_RUN,
  type ParsedGmailMessageFixture,
} from '@aicaa/domain';
import {
  createOrUpdatePendingCommunicationAccount,
  getCommunicationAccountByOrganization,
  getEmailAttentionByEventId,
  persistConnectedCommunicationAccount,
  persistGmailHistoryPageTransaction,
  recordEmailAttentionDecision,
} from '../src/index.js';
import type { DbClient } from '../src/client/create-prisma-client.js';
import { createTestDatabase, type TestDatabase } from '../src/client/create-test-database.js';
import {
  GMAIL_HISTORY_PAGE_TRANSACTION_MAX_WAIT_MS,
  GMAIL_HISTORY_PAGE_TRANSACTION_TIMEOUT_MS,
} from '../src/transactions/gmail-transactions.js';

const org = 'org_gmail_ei_batch';
const accountId = 'acct_gmail_ei_batch';
const now = '2026-12-22T10:00:00.000Z';
const purgeAt = '2026-12-29T10:00:00.000Z';

function inboxMessage(index: number, prefix: string): ParsedGmailMessageFixture {
  const providerMessageId = `${prefix}_msg_${String(index).padStart(3, '0')}`;
  return {
    eventId: asCommunicationEventId(`cevt_${providerMessageId}`),
    providerMessageId,
    providerThreadId: `thread_${providerMessageId}`,
    internalDate: now,
    receivedAt: now,
    fromAddress: 'sender@example.com',
    toAddresses: ['owner@example.com'],
    subject: 'Hello',
    snippet: 'Body preview',
    labelIds: ['INBOX'],
    hasAttachments: false,
    attachmentMetadata: [],
    excerptId: asTemporaryCommunicationExcerptId(`tcex_${providerMessageId}`),
    excerptContent: 'temporary excerpt',
    excerptPurgeAt: purgeAt,
  };
}

function countTransactionQueries(prisma: DbClient): {
  db: DbClient;
  getCount: () => number;
} {
  let queries = 0;
  const db = {
    $transaction: (fn: (tx: unknown) => Promise<unknown>, options?: unknown) =>
      prisma.$transaction(async (tx) => {
        const counted = new Proxy(tx, {
          get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (value && typeof value === 'object') {
              return new Proxy(value, {
                get(model, method, modelReceiver) {
                  const orig = Reflect.get(model, method, modelReceiver);
                  if (typeof orig !== 'function') {
                    return orig;
                  }
                  return async (...args: unknown[]) => {
                    queries += 1;
                    return orig.apply(model, args);
                  };
                },
              });
            }
            if (typeof value === 'function') {
              return value.bind(target);
            }
            return value;
          },
        });
        return fn(counted);
      }, options as never),
  } as unknown as DbClient;
  return { db, getCount: () => queries };
}

function delayQueries(prisma: DbClient, delayMs: number, timeoutMs?: number): DbClient {
  return {
    $transaction: (fn: (tx: unknown) => Promise<unknown>, options?: { timeout?: number }) =>
      prisma.$transaction(
        async (tx) => {
          const delayed = new Proxy(tx, {
            get(target, prop, receiver) {
              const value = Reflect.get(target, prop, receiver);
              if (value && typeof value === 'object') {
                return new Proxy(value, {
                  get(model, method, modelReceiver) {
                    const orig = Reflect.get(model, method, modelReceiver);
                    if (typeof orig !== 'function') {
                      return orig;
                    }
                    return async (...args: unknown[]) => {
                      await new Promise((resolve) => setTimeout(resolve, delayMs));
                      return orig.apply(model, args);
                    };
                  },
                });
              }
              if (typeof value === 'function') {
                return value.bind(target);
              }
              return value;
            },
          });
          return fn(delayed);
        },
        timeoutMs != null ? { timeout: timeoutMs, maxWait: 2_000 } : (options as never),
      ),
  } as unknown as DbClient;
}

describe('Gmail history-page Email Intelligence batch persistence', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
    await createOrUpdatePendingCommunicationAccount(db.prisma, {
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-ei-batch',
    });
    await persistConnectedCommunicationAccount(db.prisma, {
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-ei-batch',
      connectedAt: now,
      historyId: 'hist_1',
    });
  });

  afterAll(async () => {
    await db.close();
  });

  it('uses an explicit interactive-transaction budget above the Prisma 5s default', () => {
    expect(GMAIL_HISTORY_PAGE_TRANSACTION_TIMEOUT_MS).toBeGreaterThan(5_000);
    expect(GMAIL_HISTORY_PAGE_TRANSACTION_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    expect(GMAIL_HISTORY_PAGE_TRANSACTION_MAX_WAIT_MS).toBeGreaterThanOrEqual(2_000);
  });

  it('records attention for a full bounded page with a batched query count', async () => {
    const counted = countTransactionQueries(db.prisma);
    const messages = Array.from({ length: MAX_GMAIL_MESSAGES_PER_RUN }, (_, index) =>
      inboxMessage(index + 1, 'batch'),
    );

    const page = await persistGmailHistoryPageTransaction({
      db: counted.db,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_1',
      historyIdAfter: 'hist_2',
      ingestRunId: 'run_ei_batch',
      syncedAt: now,
      messages,
      recordEmailAttention: true,
    });

    expect(page.eventsCreated).toBe(MAX_GMAIL_MESSAGES_PER_RUN);
    expect(page.account.historyId).toBe('hist_2');
    expect(counted.getCount()).toBeLessThan(120);
    expect(counted.getCount()).toBeGreaterThan(50);

    const attention = await getEmailAttentionByEventId(db.prisma, org, messages[0]!.eventId);
    expect(attention?.state).toBe('open');
    const audits = await db.prisma.auditEvent.count({
      where: { organizationId: org, action: 'email_intelligence.attention_recognized' },
    });
    expect(audits).toBe(MAX_GMAIL_MESSAGES_PER_RUN);
  });

  it('re-ingests without duplicating events or recognition audits and preserves Owner decisions', async () => {
    const message = inboxMessage(1, 'batch');
    await recordEmailAttentionDecision(db.prisma, {
      organizationId: org,
      communicationEventId: message.eventId,
      state: 'later',
      laterUntil: '2026-12-23T10:00:00.000Z',
      decidedAt: now,
    });

    const page = await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_2',
      historyIdAfter: 'hist_3',
      ingestRunId: 'run_ei_batch_retry',
      syncedAt: '2026-12-22T11:00:00.000Z',
      messages: [message],
      recordEmailAttention: true,
    });

    expect(page.eventsCreated).toBe(0);
    expect(page.eventsUpdated).toBe(1);
    expect(
      await db.prisma.communicationEvent.count({
        where: { organizationId: org, providerMessageId: message.providerMessageId },
      }),
    ).toBe(1);
    const attention = await getEmailAttentionByEventId(db.prisma, org, message.eventId);
    expect(attention?.state).toBe('later');
    expect(
      await db.prisma.auditEvent.count({
        where: {
          organizationId: org,
          communicationEventId: message.eventId,
          action: 'email_intelligence.attention_recognized',
        },
      }),
    ).toBe(1);
  });

  it('completes a delayed full EI page that previously exceeded the default 5s timeout', async () => {
    const delayed = delayQueries(db.prisma, 20);
    const messages = Array.from({ length: MAX_GMAIL_MESSAGES_PER_RUN }, (_, index) =>
      inboxMessage(index + 1, 'delay'),
    );
    const started = Date.now();
    const page = await persistGmailHistoryPageTransaction({
      db: delayed,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_3',
      historyIdAfter: 'hist_4',
      ingestRunId: 'run_ei_delay',
      syncedAt: now,
      messages,
      recordEmailAttention: true,
    });
    expect(page.eventsCreated).toBe(MAX_GMAIL_MESSAGES_PER_RUN);
    expect(page.account.historyId).toBe('hist_4');
    expect(Date.now() - started).toBeLessThan(GMAIL_HISTORY_PAGE_TRANSACTION_TIMEOUT_MS);
  });

  it('rolls back events, excerpts, attention, and the history cursor when the transaction times out', async () => {
    const before = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(before?.historyId).toBe('hist_4');
    const eventsBefore = await db.prisma.communicationEvent.count({
      where: { organizationId: org },
    });
    const excerptsBefore = await db.prisma.temporaryCommunicationExcerpt.count({
      where: { organizationId: org },
    });
    const attentionBefore = await db.prisma.emailAttention.count({
      where: { organizationId: org },
    });

    const timedOut = delayQueries(db.prisma, 15, 80);
    const message = inboxMessage(1, 'timeout');
    await expect(
      persistGmailHistoryPageTransaction({
        db: timedOut,
        organizationId: org,
        accountId,
        historyIdBefore: 'hist_4',
        historyIdAfter: 'hist_timeout',
        ingestRunId: 'run_ei_timeout',
        syncedAt: now,
        messages: [message],
        recordEmailAttention: true,
      }),
    ).rejects.toMatchObject({ code: 'P2028' });

    const after = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(after?.historyId).toBe('hist_4');
    expect(await db.prisma.communicationEvent.count({ where: { organizationId: org } })).toBe(
      eventsBefore,
    );
    expect(
      await db.prisma.temporaryCommunicationExcerpt.count({ where: { organizationId: org } }),
    ).toBe(excerptsBefore);
    expect(await db.prisma.emailAttention.count({ where: { organizationId: org } })).toBe(
      attentionBefore,
    );
    expect(
      await db.prisma.communicationEvent.count({
        where: { organizationId: org, providerMessageId: message.providerMessageId },
      }),
    ).toBe(0);
  });

  it('keeps excerpt purgeAt on first ingest and does not resurrect a purged excerpt', async () => {
    const message = inboxMessage(1, 'retain');
    await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_4',
      historyIdAfter: 'hist_5',
      ingestRunId: 'run_ei_retain',
      syncedAt: now,
      messages: [message],
      recordEmailAttention: true,
    });
    const excerpt = await db.prisma.temporaryCommunicationExcerpt.findUnique({
      where: { communicationEventId: message.eventId },
    });
    expect(excerpt?.purgeAt.toISOString()).toBe(purgeAt);
    expect(excerpt?.purgedAt).toBeNull();

    await db.prisma.temporaryCommunicationExcerpt.update({
      where: { communicationEventId: message.eventId },
      data: { content: '', purgedAt: new Date(now) },
    });

    await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_5',
      historyIdAfter: 'hist_6',
      ingestRunId: 'run_ei_retain_retry',
      syncedAt: '2026-12-22T12:00:00.000Z',
      messages: [
        {
          ...message,
          excerptId: asTemporaryCommunicationExcerptId('tcex_retain_retry'),
          excerptContent: 'must not resurrect',
        },
      ],
      recordEmailAttention: true,
    });
    const after = await db.prisma.temporaryCommunicationExcerpt.findUnique({
      where: { communicationEventId: message.eventId },
    });
    expect(after?.purgedAt).not.toBeNull();
    expect(after?.content).toBe('');
  });

  it('writes unique recognition audit ids for later pages in the same ingest run', async () => {
    const firstPage = [inboxMessage(1, 'auditpage1'), inboxMessage(2, 'auditpage1')];
    const secondPage = [inboxMessage(1, 'auditpage2'), inboxMessage(2, 'auditpage2')];

    await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_6',
      historyIdAfter: 'hist_7',
      ingestRunId: 'run_ei_multipage',
      syncedAt: now,
      messages: firstPage,
      recordEmailAttention: true,
    });
    await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: 'hist_7',
      historyIdAfter: 'hist_8',
      ingestRunId: 'run_ei_multipage',
      syncedAt: now,
      messages: secondPage,
      recordEmailAttention: true,
    });

    const audits = await db.prisma.auditEvent.findMany({
      where: { organizationId: org, action: 'email_intelligence.attention_recognized' },
      select: { id: true, communicationEventId: true, gmailSyncRunId: true },
    });
    const multipageAudits = audits.filter((audit) => audit.gmailSyncRunId === 'run_ei_multipage');
    expect(multipageAudits).toHaveLength(4);
    expect(new Set(multipageAudits.map((audit) => audit.id)).size).toBe(4);
    expect(
      await db.prisma.emailAttention.count({
        where: {
          organizationId: org,
          communicationEventId: {
            in: [...firstPage, ...secondPage].map((message) => message.eventId),
          },
        },
      }),
    ).toBe(4);
  });
});
