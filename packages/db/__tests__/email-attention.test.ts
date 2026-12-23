import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asCommunicationEventId,
  asTemporaryCommunicationExcerptId,
  type ParsedGmailMessageFixture,
} from '@aicaa/domain';
import {
  createOrUpdatePendingCommunicationAccount,
  getCommunicationEventByProviderMessageId,
  getEmailAttentionByEventId,
  listCommunicationEventsByIds,
  listCommunicationEventsByProviderThreadIds,
  listEmailAttentionByEventIds,
  markEmailAttentionShown,
  markEmailAttentionShownMany,
  persistConnectedCommunicationAccount,
  persistGmailHistoryPageTransaction,
  recordEmailAttentionDecision,
  listEligibleGmailIntakeEvents,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/client/create-test-database.js';

const org = 'org_ei_attention';
const now = '2026-12-21T12:00:00.000Z';
const later = '2026-12-21T12:05:00.000Z';
const purgeAt = '2026-12-28T12:00:00.000Z';

function message(
  overrides: Partial<ParsedGmailMessageFixture> &
    Pick<ParsedGmailMessageFixture, 'eventId' | 'providerMessageId'>,
): ParsedGmailMessageFixture {
  return {
    providerThreadId: 'thread_ei',
    internalDate: now,
    fromAddress: 'pat@example.com',
    toAddresses: ['owner@example.com'],
    subject: 'Lease renewal',
    snippet: 'Please review',
    labelIds: ['INBOX'],
    hasAttachments: false,
    attachmentMetadata: [],
    excerptId: asTemporaryCommunicationExcerptId(`ex_${overrides.providerMessageId}`),
    excerptContent: 'capped excerpt only',
    excerptPurgeAt: purgeAt,
    ...overrides,
  };
}

describe('Email Intelligence persistence (PGlite)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
    await createOrUpdatePendingCommunicationAccount(db.prisma, {
      organizationId: org,
      accountId: 'acct_ei',
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-ei',
    });
    await persistConnectedCommunicationAccount(db.prisma, {
      organizationId: org,
      accountId: 'acct_ei',
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-ei',
      connectedAt: now,
      historyId: 'hist_1',
    });
  });

  afterAll(async () => {
    await db.close();
  });

  it('keeps Inbox-only persist when EI policy is omitted', async () => {
    const page = await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId: 'acct_ei',
      historyIdBefore: 'hist_1',
      historyIdAfter: 'hist_2',
      ingestRunId: 'run_inbox_only',
      syncedAt: now,
      messages: [
        message({
          eventId: asCommunicationEventId('evt_inbox'),
          providerMessageId: 'msg_inbox',
        }),
        message({
          eventId: asCommunicationEventId('evt_filtered'),
          providerMessageId: 'msg_filtered',
          labelIds: ['Label_craigslist'],
        }),
      ],
    });

    expect(page.eventsCreated).toBe(1);
    expect(page.messagesSkipped).toBe(1);
    expect(
      await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_filtered'),
    ).toBeNull();
    expect(await getEmailAttentionByEventId(db.prisma, org, 'evt_inbox')).toBeNull();
  });

  it('persists allow-listed mail and records attention when EI is enabled', async () => {
    await db.prisma.recipient.create({
      data: {
        id: 'rcp_ei_client',
        organizationId: org,
        displayName: 'Pat Client',
        email: 'pat@example.com',
        emailNormalized: 'pat@example.com',
        relationshipLabel: 'client',
        active: true,
      },
    });

    const page = await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId: 'acct_ei',
      historyIdBefore: 'hist_2',
      historyIdAfter: 'hist_3',
      ingestRunId: 'run_ei_allow',
      syncedAt: later,
      persistPolicy: { additionalLabelIds: ['Label_craigslist'] },
      recordEmailAttention: true,
      messages: [
        message({
          eventId: asCommunicationEventId('evt_allow'),
          providerMessageId: 'msg_allow',
          labelIds: ['Label_craigslist'],
        }),
      ],
    });

    expect(page.eventsCreated).toBe(1);
    const stored = await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_allow');
    expect(stored?.labelIds).toEqual(['Label_craigslist']);
    expect(stored?.suggestionProcessingStatus).toBe('skipped_irrelevant');

    const attention = await getEmailAttentionByEventId(db.prisma, org, stored!.id);
    expect(attention).toMatchObject({
      category: 'clients',
      attentionLevel: 'relevant',
      state: 'open',
      firstShownAt: null,
    });

    const shown = await markEmailAttentionShown(db.prisma, {
      organizationId: org,
      communicationEventId: stored!.id,
      shownAt: later,
    });
    expect(shown.firstShownAt).toBe(later);
    const shownAgain = await markEmailAttentionShown(db.prisma, {
      organizationId: org,
      communicationEventId: stored!.id,
      shownAt: '2026-12-21T13:00:00.000Z',
    });
    expect(shownAgain.firstShownAt).toBe(later);
    expect(shownAgain.lastShownAt).toBe('2026-12-21T13:00:00.000Z');

    const decided = await recordEmailAttentionDecision(db.prisma, {
      organizationId: org,
      communicationEventId: stored!.id,
      state: 'later',
      laterUntil: '2026-12-22T12:00:00.000Z',
      decidedAt: later,
    });
    expect(decided.state).toBe('later');

    const audit = await db.prisma.auditEvent.findFirst({
      where: { organizationId: org, action: 'email_intelligence.attention_recognized' },
    });
    expect(audit?.note).toContain('ei_attention');
    expect(audit?.note).not.toContain('Lease renewal');
    expect(audit?.note).not.toContain('capped excerpt');

    const intake = await listEligibleGmailIntakeEvents(db.prisma, {
      organizationId: org,
      now: later,
      limit: 25,
    });
    expect(intake.items.map((item) => item.providerMessageId)).not.toContain('msg_allow');
  });

  it('loads review candidates and shown markers in set-based queries', async () => {
    const events = await listCommunicationEventsByIds(db.prisma, org, ['evt_allow', 'missing']);
    expect(events.map((event) => event.id)).toEqual(['evt_allow']);
    const threadEvents = await listCommunicationEventsByProviderThreadIds(db.prisma, org, [
      'thread_ei',
    ]);
    expect(threadEvents.map((event) => event.providerMessageId)).toEqual(
      expect.arrayContaining(['msg_inbox', 'msg_allow']),
    );
    const attention = await listEmailAttentionByEventIds(db.prisma, org, ['evt_allow']);
    expect(attention).toHaveLength(1);

    await markEmailAttentionShownMany(db.prisma, {
      organizationId: org,
      communicationEventIds: ['evt_allow'],
      shownAt: '2026-12-21T14:00:00.000Z',
    });
    const shown = await getEmailAttentionByEventId(db.prisma, org, 'evt_allow');
    expect(shown?.firstShownAt).toBe(later);
    expect(shown?.lastShownAt).toBe('2026-12-21T14:00:00.000Z');
  });
});
