// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOrganizationId, asOwnerId, GMAIL_READONLY_SCOPE, ownerActor } from '@aicaa/domain';
import {
  getCommunicationAccountByOrganization,
  getCommunicationEventByProviderMessageId,
  persistGmailConnectionTransaction,
  persistGmailHistoryPageTransaction,
  recordEmailAttentionDecision,
  upsertEmailAttentionRecognition,
} from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';
import { CIPHERTEXT_PURPOSE, encryptToken } from '@/lib/gmail/token-encryption';
import {
  gmailGapRecoveryAfterQuery,
  MAX_MESSAGES_PER_RUN,
  runGmailAccountSync,
  runOwnerGmailSync,
} from '@/lib/gmail/sync-engine';
import { GmailSyncError } from '@/lib/gmail/sync-errors';
import type { GmailApiClient } from '@/lib/gmail/gmail-api-client';
import { ENABLE_EMAIL_INTELLIGENCE_ENV } from '@/lib/gmail/email-intelligence-config';

const org = 'org_gap_recovery';
const owner = ownerActor(asOwnerId('owner_gap_recovery'), asOrganizationId(org));
const now = '2026-12-22T12:00:00.000Z';
const accountId = 'cacct_gap_recovery';
const credentialId = 'gcred_gap_recovery';

const material = {
  key: Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'hex'),
  version: '1',
};

function b64url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function ctx(requestId: string, at = now) {
  return { owner, db: db.prisma, now: at, requestId };
}

function inboxMessage(id: string) {
  return {
    id,
    threadId: `thread_${id}`,
    labelIds: ['INBOX'],
    snippet: 'hi',
    internalDate: '1797868800000',
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: 'sender@example.com' },
        { name: 'To', value: 'owner@example.com' },
        { name: 'Subject', value: 'Hello' },
      ],
      body: { data: b64url(`Body ${id}`) },
    },
  };
}

function recoveryClient(input: { historyId: string; messageIds: string[] }): GmailApiClient {
  return {
    getAttachment: vi.fn() as GmailApiClient['getAttachment'],
    sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
    getProfile: vi.fn(async () => ({ historyId: input.historyId })),
    listHistory: vi.fn(),
    listMessages: vi.fn(async () => ({
      messages: input.messageIds.map((id) => ({ id })),
    })),
    getMessage: vi.fn(async ({ messageId }) => inboxMessage(messageId)),
  };
}

let db: TestDatabase;
const originalEi = process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];

describe('Gmail Inbox gap recovery', () => {
  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    clearDbTestRuntime();
    await db.close();
  });

  beforeEach(async () => {
    installDbTestRuntime(db.prisma);
    process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = 'true';
    await persistGmailConnectionTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-gap',
      connectedAt: now,
      credential: {
        id: credentialId,
        encryptedRefreshToken: encryptToken(
          'rt_gap_recovery',
          CIPHERTEXT_PURPOSE.GMAIL_REFRESH_TOKEN,
          material,
        ),
        grantedScopes: GMAIL_READONLY_SCOPE,
        encryptionKeyVersion: '1',
      },
      audit: {
        id: `audit_gap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        organizationId: org,
        actorKind: 'owner',
        ownerId: owner.ownerId,
        action: 'gmail_connected',
        outcome: 'succeeded',
        recordedAt: now,
      },
    });
    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: {
        historyId: '1000',
        historyState: 'resync_required',
        status: 'resync_required',
        lastSuccessAt: new Date('2026-12-01T21:50:00.000Z'),
        lastErrorAt: new Date('2026-12-22T11:00:00.000Z'),
        lastErrorCode: 'invalid_history',
      },
    });
    await db.prisma.auditEvent.deleteMany({
      where: {
        organizationId: org,
        action: { in: ['gmail_gap_recovery_cursor', 'gmail_gap_recovery_skip'] },
      },
    });
  });

  afterEach(() => {
    if (originalEi === undefined) {
      delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    } else {
      process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = originalEi;
    }
  });

  it('batches recovery, holds the stale cursor, then resumes without duplicating events', async () => {
    const messageIds = Array.from(
      { length: MAX_MESSAGES_PER_RUN + 1 },
      (_, index) => `msg_${index}`,
    );
    const firstClient = recoveryClient({ historyId: '5000', messageIds });

    const first = await runOwnerGmailSync(ctx('req_gap_partial'), {
      gmailClient: firstClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(first.run.outcome).toBe('partial');
    expect(first.run.eventsCreated).toBe(MAX_MESSAGES_PER_RUN);
    expect(first.run.historyIdAfter).toBe('1000');
    const mid = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(mid?.historyId).toBe('1000');
    expect(mid?.historyState).toBe('resync_required');
    expect(mid?.status).toBe('resync_required');
    expect(mid?.lastSuccessAt).toBe('2026-12-01T21:50:00.000Z');
    expect(mid?.lastSyncAt).toBe(now);
    const firstQuery = vi.mocked(firstClient.listMessages!).mock.calls[0]?.[0]?.q;
    expect(firstQuery).toBe(
      gmailGapRecoveryAfterQuery({
        lastSuccessAt: '2026-12-01T21:50:00.000Z',
        connectedAt: now,
        now,
      }),
    );

    const secondClient = recoveryClient({ historyId: '5100', messageIds });
    const second = await runOwnerGmailSync(ctx('req_gap_resume'), {
      gmailClient: secondClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(second.run.outcome).toBe('succeeded');
    expect(second.run.eventsCreated).toBe(1);
    expect(second.run.historyIdAfter).toBe('5000');
    expect(secondClient.getProfile).not.toHaveBeenCalled();
    expect(vi.mocked(secondClient.listMessages!).mock.calls[0]?.[0]?.q).toBe(firstQuery);
    await expect(
      db.prisma.communicationEvent.count({ where: { organizationId: org } }),
    ).resolves.toBe(MAX_MESSAGES_PER_RUN + 1);
    const done = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(done?.status).toBe('connected');
    expect(done?.historyState).toBe('valid');
    expect(done?.historyId).toBe('5000');
  });

  it('does not shrink the recovery window when lastSyncAt moves during a partial batch', () => {
    const stable = gmailGapRecoveryAfterQuery({
      lastSuccessAt: '2026-12-01T21:50:00.000Z',
      connectedAt: '2026-11-01T00:00:00.000Z',
      now,
    });
    const afterPartial = gmailGapRecoveryAfterQuery({
      lastSuccessAt: '2026-12-01T21:50:00.000Z',
      connectedAt: '2026-11-01T00:00:00.000Z',
      now: '2026-12-22T13:00:00.000Z',
    });
    expect(afterPartial).toBe(stable);
    expect(stable).toBe(
      `after:${Math.floor((Date.parse('2026-12-01T21:50:00.000Z') - 2 * 24 * 60 * 60 * 1000) / 1000)}`,
    );
  });

  it('does not duplicate an already persisted message and preserves Owner decisions', async () => {
    await persistGmailHistoryPageTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      historyIdBefore: '1000',
      historyIdAfter: '1000',
      ingestRunId: 'run_seed_existing',
      syncedAt: now,
      holdCursor: true,
      recordEmailAttention: true,
      messages: [
        {
          eventId: 'cevt_existing_gap' as never,
          providerMessageId: 'msg_existing',
          providerThreadId: 'thread_msg_existing',
          internalDate: now,
          receivedAt: now,
          fromAddress: 'sender@example.com',
          toAddresses: ['owner@example.com'],
          subject: 'Hello',
          snippet: 'hi',
          labelIds: ['INBOX'],
          hasAttachments: false,
          attachmentMetadata: [],
          excerptId: 'tcex_existing_gap' as never,
          excerptContent: 'Body msg_existing',
          excerptPurgeAt: '2026-12-29T12:00:00.000Z',
        },
      ],
    });
    const existing = await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_existing');
    await upsertEmailAttentionRecognition(db.prisma, {
      organizationId: org,
      communicationEventId: existing!.id,
      communicationAccountId: accountId,
      providerThreadId: existing!.providerThreadId,
      category: 'vendors',
      attentionLevel: 'other',
      recognizedAt: now,
    });
    await recordEmailAttentionDecision(db.prisma, {
      organizationId: org,
      communicationEventId: existing!.id,
      state: 'dismiss',
      decidedAt: now,
    });

    const client = recoveryClient({
      historyId: '5200',
      messageIds: ['msg_existing', 'msg_new'],
    });
    const result = await runOwnerGmailSync(ctx('req_gap_dedupe'), {
      gmailClient: client,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.outcome).toBe('succeeded');
    expect(result.run.eventsCreated).toBe(1);
    expect(client.getMessage).toHaveBeenCalledTimes(1);
    expect(client.getMessage).toHaveBeenCalledWith({
      accessToken: 'access_token_memory_only',
      messageId: 'msg_new',
    });
    await expect(
      db.prisma.communicationEvent.count({
        where: { organizationId: org, providerMessageId: 'msg_existing' },
      }),
    ).resolves.toBe(1);
    const attention = await db.prisma.emailAttention.findFirst({
      where: { organizationId: org, communicationEventId: existing!.id },
    });
    expect(attention?.state).toBe('dismiss');
  });

  it('keeps needs_reauth when recovery cannot refresh the Gmail grant', async () => {
    const client = recoveryClient({ historyId: '5300', messageIds: [] });
    const result = await runOwnerGmailSync(ctx('req_gap_reauth'), {
      gmailClient: client,
      getAccessToken: vi.fn(async () => {
        throw new GmailSyncError('needs_reauth');
      }),
    });
    expect(result.run.outcome).toBe('needs_reauth');
    expect(client.getProfile).not.toHaveBeenCalled();
    const account = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(account?.status).toBe('needs_reauth');
  });

  it('lets cron recover a resync_required account through the same engine', async () => {
    const client = recoveryClient({ historyId: '5400', messageIds: ['msg_cron'] });
    const result = await runGmailAccountSync(
      {
        db: db.prisma,
        organizationId: org,
        accountId,
        trigger: 'cron',
        actor: { kind: 'system', systemId: 'gmail_poll' },
        now,
        requestId: 'req_gap_cron',
        allowInitial: false,
      },
      {
        gmailClient: client,
        getAccessToken: vi.fn(async () => 'access_token_memory_only'),
      },
    );
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') {
      return;
    }
    expect(result.run.outcome).toBe('succeeded');
    expect(result.run.eventsCreated).toBe(1);
    const account = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(account?.historyId).toBe('5400');
    expect(account?.historyState).toBe('valid');
  });

  it('does not stall when newer skipped messages fill the per-run examine budget', async () => {
    const skippedIds = Array.from({ length: 101 }, (_, index) => `skip_${index}`);
    const messageIds = [...skippedIds, 'msg_after_skips'];
    const clientFor = () => {
      const client = recoveryClient({ historyId: '6100', messageIds });
      client.getMessage = vi.fn(async ({ messageId }) => {
        if (messageId.startsWith('skip_')) {
          return {
            ...inboxMessage(messageId),
            payload: {
              ...inboxMessage(messageId).payload,
              headers: [
                ...inboxMessage(messageId).payload.headers,
                { name: 'X-Rocket-Generated', value: 'owner-event-notification' },
              ],
            },
          };
        }
        if (messageId === 'msg_gone') {
          throw new GmailSyncError('malformed_message');
        }
        return inboxMessage(messageId);
      });
      return client;
    };

    const first = await runOwnerGmailSync(ctx('req_gap_skips_1'), {
      gmailClient: clientFor(),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(first.run.outcome).toBe('partial');
    expect(first.run.eventsCreated).toBe(0);
    await expect(
      getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_after_skips'),
    ).resolves.toBeNull();

    const second = await runOwnerGmailSync(ctx('req_gap_skips_2'), {
      gmailClient: clientFor(),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(second.run.outcome).toBe('succeeded');
    expect(second.run.eventsCreated).toBe(1);
    await expect(
      getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_after_skips'),
    ).resolves.not.toBeNull();
    await expect(
      db.prisma.communicationEvent.count({
        where: { organizationId: org, providerMessageId: { startsWith: 'skip_' } },
      }),
    ).resolves.toBe(0);
    const account = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(account?.historyState).toBe('valid');
    expect(account?.historyId).toBe('6100');
  });

  it('reaches Inbox mail beyond the first 1,000 listed messages across runs', async () => {
    const messageIds = Array.from({ length: 1001 }, (_, index) => `bulk_${index}`);
    const pagedClient = () => {
      const client = recoveryClient({ historyId: '6200', messageIds: [] });
      client.listMessages = vi.fn(async ({ pageToken }) => {
        const start = pageToken ? Number(pageToken) : 0;
        const slice = messageIds.slice(start, start + 100);
        return {
          messages: slice.map((id) => ({ id })),
          nextPageToken: start + 100 < messageIds.length ? String(start + 100) : undefined,
        };
      });
      return client;
    };

    let lastOutcome = 'partial';
    for (let attempt = 0; attempt < 25 && lastOutcome === 'partial'; attempt += 1) {
      const result = await runOwnerGmailSync(ctx(`req_gap_bulk_${attempt}`), {
        gmailClient: pagedClient(),
        getAccessToken: vi.fn(async () => 'access_token_memory_only'),
      });
      lastOutcome = result.run.outcome;
    }
    expect(lastOutcome).toBe('succeeded');
    await expect(
      getCommunicationEventByProviderMessageId(db.prisma, org, 'bulk_1000'),
    ).resolves.not.toBeNull();
    await expect(
      db.prisma.communicationEvent.count({
        where: { organizationId: org, providerMessageId: { startsWith: 'bulk_' } },
      }),
    ).resolves.toBe(1001);
    const account = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(account?.historyId).toBe('6200');
    expect(account?.historyState).toBe('valid');
  }, 30_000);

  it('keeps the first recovery historyId when later mail leaves the Inbox before completion', async () => {
    const messageIds = Array.from(
      { length: MAX_MESSAGES_PER_RUN + 1 },
      (_, index) => `cur_${index}`,
    );
    const first = await runOwnerGmailSync(ctx('req_gap_cursor_1'), {
      gmailClient: recoveryClient({ historyId: '7000', messageIds }),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(first.run.outcome).toBe('partial');

    const secondClient = recoveryClient({ historyId: '7999', messageIds });
    const second = await runOwnerGmailSync(ctx('req_gap_cursor_2'), {
      gmailClient: secondClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(second.run.outcome).toBe('succeeded');
    expect(second.run.historyIdAfter).toBe('7000');
    expect(secondClient.getProfile).not.toHaveBeenCalled();
    const account = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(account?.historyId).toBe('7000');

    const incrementalClient: GmailApiClient = {
      getAttachment: vi.fn() as GmailApiClient['getAttachment'],
      sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
      getProfile: vi.fn(),
      listHistory: vi.fn(async () => ({
        historyId: '7100',
        history: [{ id: '7050', messagesAdded: [{ message: { id: 'msg_left_inbox' } }] }],
      })),
      getMessage: vi.fn(async () => inboxMessage('msg_left_inbox')),
    };
    const incremental = await runOwnerGmailSync(ctx('req_gap_cursor_hist'), {
      gmailClient: incrementalClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(incremental.run.outcome).toBe('succeeded');
    expect(incrementalClient.listHistory).toHaveBeenCalledWith({
      accessToken: 'access_token_memory_only',
      startHistoryId: '7000',
      pageToken: undefined,
    });
    await expect(
      getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_left_inbox'),
    ).resolves.not.toBeNull();
  });

  it('keeps the first capture and skipped ids when recovery starts from an expired cursor', async () => {
    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: {
        historyId: '2000',
        historyState: 'valid',
        status: 'connected',
        lastSuccessAt: new Date('2026-12-01T21:50:00.000Z'),
        lastErrorAt: null,
        lastErrorCode: null,
      },
    });

    const mailIds = Array.from({ length: MAX_MESSAGES_PER_RUN + 1 }, (_, index) => `exp_${index}`);
    const messageIds = ['skip_expired_a', 'skip_expired_b', ...mailIds];
    const clientFor = (historyId: string) => {
      const client = recoveryClient({ historyId, messageIds });
      client.listHistory = vi.fn(async () => {
        throw new GmailSyncError('invalid_history');
      });
      client.getMessage = vi.fn(async ({ messageId }) => {
        if (messageId.startsWith('skip_')) {
          return {
            ...inboxMessage(messageId),
            payload: {
              ...inboxMessage(messageId).payload,
              headers: [
                ...inboxMessage(messageId).payload.headers,
                { name: 'X-Rocket-Generated', value: 'owner-event-notification' },
              ],
            },
          };
        }
        return inboxMessage(messageId);
      });
      return client;
    };

    const firstClient = clientFor('7000');
    const first = await runOwnerGmailSync(ctx('req_expired_1', '2026-12-22T12:00:00.000Z'), {
      gmailClient: firstClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(first.run.outcome).toBe('partial');
    expect(firstClient.listHistory).toHaveBeenCalled();
    expect(first.run.historyIdAfter).toBe('2000');
    const mid = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(mid?.status).toBe('resync_required');
    expect(mid?.historyId).toBe('2000');
    expect(mid?.lastErrorAt).toBe('2026-12-22T12:00:00.000Z');
    await expect(
      db.prisma.auditEvent.count({
        where: { organizationId: org, action: 'gmail_gap_recovery_cursor', note: '7000' },
      }),
    ).resolves.toBe(1);
    await expect(
      db.prisma.auditEvent.count({
        where: {
          organizationId: org,
          action: 'gmail_gap_recovery_skip',
          note: { in: ['skip_expired_a', 'skip_expired_b'] },
        },
      }),
    ).resolves.toBe(2);

    const secondClient = clientFor('7500');
    const second = await runOwnerGmailSync(ctx('req_expired_2', '2026-12-22T12:05:00.000Z'), {
      gmailClient: secondClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(second.run.outcome).toBe('succeeded');
    expect(second.run.historyIdAfter).toBe('7000');
    expect(secondClient.getProfile).not.toHaveBeenCalled();
    expect(secondClient.getMessage).toHaveBeenCalledTimes(1);
    expect(secondClient.getMessage).toHaveBeenCalledWith({
      accessToken: 'access_token_memory_only',
      messageId: 'exp_50',
    });
    const done = await getCommunicationAccountByOrganization(db.prisma, org);
    expect(done?.historyId).toBe('7000');
    expect(done?.historyState).toBe('valid');

    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: {
        historyId: '7000',
        historyState: 'resync_required',
        status: 'resync_required',
        lastErrorAt: new Date('2026-12-22T13:00:00.000Z'),
        lastErrorCode: 'invalid_history',
      },
    });
    const laterEpisode = recoveryClient({ historyId: '8100', messageIds: ['msg_later_episode'] });
    const later = await runOwnerGmailSync(ctx('req_expired_later', '2026-12-22T13:05:00.000Z'), {
      gmailClient: laterEpisode,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(later.run.outcome).toBe('succeeded');
    expect(later.run.historyIdAfter).toBe('8100');
    expect(laterEpisode.getProfile).toHaveBeenCalled();
  });

  it('resumes the expired-cursor episode after needs_reauth and reconnect', async () => {
    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: {
        historyId: '2000',
        historyState: 'valid',
        status: 'connected',
        lastSuccessAt: new Date('2026-12-01T21:50:00.000Z'),
        lastErrorAt: null,
        lastErrorCode: null,
      },
    });
    const mailIds = Array.from({ length: MAX_MESSAGES_PER_RUN + 1 }, (_, index) => `re_${index}`);
    const messageIds = ['skip_reauth', ...mailIds];
    const clientFor = (historyId: string) => {
      const client = recoveryClient({ historyId, messageIds });
      client.listHistory = vi.fn(async () => {
        throw new GmailSyncError('invalid_history');
      });
      client.getMessage = vi.fn(async ({ messageId }) => {
        if (messageId === 'skip_reauth') {
          return {
            ...inboxMessage(messageId),
            payload: {
              ...inboxMessage(messageId).payload,
              headers: [
                ...inboxMessage(messageId).payload.headers,
                { name: 'X-Rocket-Generated', value: 'owner-event-notification' },
              ],
            },
          };
        }
        return inboxMessage(messageId);
      });
      return client;
    };

    const first = await runOwnerGmailSync(ctx('req_reauth_1', '2026-12-22T12:00:00.000Z'), {
      gmailClient: clientFor('7000'),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(first.run.outcome).toBe('partial');

    const interrupted = clientFor('7500');
    interrupted.getMessage = vi.fn(async () => {
      throw new GmailSyncError('needs_reauth');
    });
    const failed = await runOwnerGmailSync(ctx('req_reauth_2', '2026-12-22T12:05:00.000Z'), {
      gmailClient: interrupted,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(failed.run.outcome).toBe('needs_reauth');

    await persistGmailConnectionTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-gap',
      connectedAt: '2026-12-22T12:10:00.000Z',
      credential: {
        id: credentialId,
        encryptedRefreshToken: encryptToken(
          'rt_gap_recovery',
          CIPHERTEXT_PURPOSE.GMAIL_REFRESH_TOKEN,
          material,
        ),
        grantedScopes: GMAIL_READONLY_SCOPE,
        encryptionKeyVersion: '1',
      },
      audit: {
        id: `audit_reconnect_${Date.now()}`,
        organizationId: org,
        actorKind: 'owner',
        ownerId: owner.ownerId,
        action: 'gmail_connected',
        outcome: 'succeeded',
        recordedAt: '2026-12-22T12:10:00.000Z',
      },
    });

    const resumedClient = clientFor('7600');
    const resumed = await runOwnerGmailSync(ctx('req_reauth_3', '2026-12-22T12:15:00.000Z'), {
      gmailClient: resumedClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(resumed.run.outcome).toBe('succeeded');
    expect(resumed.run.historyIdAfter).toBe('7000');
    expect(resumedClient.getProfile).not.toHaveBeenCalled();
    expect(resumedClient.getMessage).not.toHaveBeenCalledWith({
      accessToken: 'access_token_memory_only',
      messageId: 'skip_reauth',
    });
  });

  it('uses history.list from the recovered cursor on the next owner and cron sync', async () => {
    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: {
        historyId: '2000',
        historyState: 'valid',
        status: 'connected',
        lastSuccessAt: new Date('2026-12-01T21:50:00.000Z'),
        lastErrorAt: null,
        lastErrorCode: null,
      },
    });
    const mailIds = Array.from({ length: MAX_MESSAGES_PER_RUN + 1 }, (_, index) => `inc_${index}`);
    const recoverClient = (historyId: string) => {
      const client = recoveryClient({ historyId, messageIds: mailIds });
      client.listHistory = vi.fn(async () => {
        throw new GmailSyncError('invalid_history');
      });
      return client;
    };
    await runOwnerGmailSync(ctx('req_inc_1', '2026-12-22T12:00:00.000Z'), {
      gmailClient: recoverClient('7000'),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    const finished = await runOwnerGmailSync(ctx('req_inc_2', '2026-12-22T12:05:00.000Z'), {
      gmailClient: recoverClient('7500'),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(finished.run.historyIdAfter).toBe('7000');

    const ownerIncremental: GmailApiClient = {
      getAttachment: vi.fn() as GmailApiClient['getAttachment'],
      sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
      getProfile: vi.fn(),
      listHistory: vi.fn(async () => ({ historyId: '7100', history: [] })),
      listMessages: vi.fn(),
      getMessage: vi.fn(),
    };
    const ownerNext = await runOwnerGmailSync(ctx('req_inc_owner', '2026-12-22T12:10:00.000Z'), {
      gmailClient: ownerIncremental,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(ownerNext.run.outcome).toBe('succeeded');
    expect(ownerIncremental.listHistory).toHaveBeenCalledWith({
      accessToken: 'access_token_memory_only',
      startHistoryId: '7000',
      pageToken: undefined,
    });
    expect(ownerIncremental.listMessages).not.toHaveBeenCalled();

    const cronIncremental: GmailApiClient = {
      getAttachment: vi.fn() as GmailApiClient['getAttachment'],
      sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
      getProfile: vi.fn(),
      listHistory: vi.fn(async () => ({ historyId: '7200', history: [] })),
      listMessages: vi.fn(),
      getMessage: vi.fn(),
    };
    const cronNext = await runGmailAccountSync(
      {
        db: db.prisma,
        organizationId: org,
        accountId,
        trigger: 'cron',
        actor: { kind: 'system', systemId: 'gmail_poll' },
        now: '2026-12-22T12:15:00.000Z',
        requestId: 'req_inc_cron',
        allowInitial: false,
      },
      {
        gmailClient: cronIncremental,
        getAccessToken: vi.fn(async () => 'access_token_memory_only'),
      },
    );
    expect(cronNext.status).toBe('completed');
    if (cronNext.status !== 'completed') {
      return;
    }
    expect(cronNext.run.outcome).toBe('succeeded');
    expect(cronIncremental.listHistory).toHaveBeenCalledWith({
      accessToken: 'access_token_memory_only',
      startHistoryId: '7100',
      pageToken: undefined,
    });
    expect(cronIncremental.listMessages).not.toHaveBeenCalled();
  });

  it('does not reuse an earlier episode checkpoint when lastSuccessAt is null', async () => {
    await db.prisma.auditEvent.create({
      data: {
        id: 'audit_old_cursor',
        organizationId: org,
        actorKind: 'system',
        systemId: 'gmail_poll',
        communicationAccountId: accountId,
        action: 'gmail_gap_recovery_cursor',
        outcome: 'succeeded',
        note: '1111',
        recordedAt: new Date('2026-12-20T00:00:00.000Z'),
      },
    });
    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: {
        historyId: '2000',
        historyState: 'valid',
        status: 'connected',
        lastSuccessAt: null,
        lastErrorAt: null,
        lastErrorCode: null,
      },
    });
    const client = recoveryClient({ historyId: '8200', messageIds: ['msg_null_success'] });
    client.listHistory = vi.fn(async () => {
      throw new GmailSyncError('invalid_history');
    });
    const result = await runOwnerGmailSync(ctx('req_null_success', '2026-12-22T12:00:00.000Z'), {
      gmailClient: client,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.outcome).toBe('succeeded');
    expect(result.run.historyIdAfter).toBe('8200');
    expect(client.getProfile).toHaveBeenCalled();
  });
});
