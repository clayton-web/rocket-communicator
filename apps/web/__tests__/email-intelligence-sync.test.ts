// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOrganizationId, asOwnerId, GMAIL_READONLY_SCOPE, ownerActor } from '@aicaa/domain';
import {
  getCommunicationEventByProviderMessageId,
  persistGmailConnectionTransaction,
} from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';
import { CIPHERTEXT_PURPOSE, encryptToken } from '@/lib/gmail/token-encryption';
import { runOwnerGmailSync } from '@/lib/gmail/sync-engine';
import type { GmailApiClient } from '@/lib/gmail/gmail-api-client';
import {
  EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV,
  ENABLE_EMAIL_INTELLIGENCE_ENV,
} from '@/lib/gmail/email-intelligence-config';

const org = 'org_ei_sync';
const owner = ownerActor(asOwnerId('owner_ei_sync'), asOrganizationId(org));
const now = '2026-12-21T16:00:00.000Z';
const accountId = 'cacct_ei_sync';
const credentialId = 'gcred_ei_sync';

const material = {
  key: Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'hex'),
  version: '1',
};

function b64url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function ctx(requestId = 'req_ei_sync') {
  return {
    owner,
    db: db.prisma,
    now,
    requestId,
  };
}

function gmailMessage(id: string, labelIds: string[]) {
  return {
    id,
    threadId: `thread_${id}`,
    labelIds,
    snippet: 'hi',
    internalDate: '1797868800000',
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: 'sender@example.com' },
        { name: 'To', value: 'owner@example.com' },
        { name: 'Subject', value: 'Hello' },
      ],
      body: { data: b64url('Hello from Gmail') },
    },
  };
}

let db: TestDatabase;
const originalFlag = process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
const originalAllowlist = process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV];

describe('Email Intelligence sync foundation', () => {
  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    clearDbTestRuntime();
    await db.close();
  });

  beforeEach(async () => {
    installDbTestRuntime(db.prisma);
    delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    delete process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV];
    await persistGmailConnectionTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-ei-sync',
      connectedAt: now,
      credential: {
        id: credentialId,
        encryptedRefreshToken: encryptToken(
          'rt_ei_sync',
          CIPHERTEXT_PURPOSE.GMAIL_REFRESH_TOKEN,
          material,
        ),
        grantedScopes: GMAIL_READONLY_SCOPE,
        encryptionKeyVersion: '1',
      },
      audit: {
        id: `audit_connect_ei_${Date.now()}`,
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
      data: { historyId: '2000', historyState: 'valid', status: 'connected' },
    });
  });

  afterEach(() => {
    if (originalFlag === undefined) {
      delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    } else {
      process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = originalFlag;
    }
    if (originalAllowlist === undefined) {
      delete process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV];
    } else {
      process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV] = originalAllowlist;
    }
  });

  function historyClient(messageId: string, labelIds: string[]): GmailApiClient {
    return {
      getAttachment: vi.fn() as GmailApiClient['getAttachment'],
      sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
      getProfile: vi.fn(),
      listHistory: vi.fn(async () => ({
        historyId: '2100',
        history: [{ id: '2050', messagesAdded: [{ message: { id: messageId } }] }],
      })),
      getMessage: vi.fn(async () => gmailMessage(messageId, labelIds)),
    };
  }

  it('keeps Inbox-only ingest when EI is disabled, even if an allow-list is set', async () => {
    process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV] = 'Label_craigslist';
    const result = await runOwnerGmailSync(ctx('req_ei_off'), {
      gmailClient: historyClient('msg_filtered_off', ['Label_craigslist']),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.eventsCreated).toBe(0);
    expect(result.run.messagesSkipped).toBe(1);
    expect(
      await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_filtered_off'),
    ).toBeNull();
  });

  it('still ingests Inbox mail when EI is disabled', async () => {
    const result = await runOwnerGmailSync(ctx('req_ei_inbox'), {
      gmailClient: historyClient('msg_inbox_off', ['INBOX']),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.eventsCreated).toBe(1);
    expect(
      await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_inbox_off'),
    ).not.toBeNull();
  });

  it('persists allow-listed mail only when EI is enabled', async () => {
    process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = 'true';
    process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV] = 'Label_craigslist';
    const result = await runOwnerGmailSync(ctx('req_ei_on'), {
      gmailClient: historyClient('msg_filtered_on', ['Label_craigslist']),
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.eventsCreated).toBe(1);
    const event = await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_filtered_on');
    expect(event?.labelIds).toEqual(['Label_craigslist']);
    const attention = await db.prisma.emailAttention.findFirst({
      where: { organizationId: org, communicationEventId: event!.id },
    });
    expect(attention?.state).toBe('open');
    expect(
      await db.prisma.auditEvent.count({
        where: { organizationId: org, action: 'email_intelligence.draft_generate' },
      }),
    ).toBe(0);
  });

  it('writes one recognition audit when the same message is synced again', async () => {
    process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = 'true';
    process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV] = 'Label_craigslist';
    const client = historyClient('msg_resync', ['INBOX']);
    await runOwnerGmailSync(ctx('req_ei_resync_1'), {
      gmailClient: client,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    await db.prisma.communicationAccount.update({
      where: { id: accountId },
      data: { historyId: '2100', historyState: 'valid' },
    });
    await runOwnerGmailSync(ctx('req_ei_resync_2'), {
      gmailClient: {
        ...client,
        listHistory: vi.fn(async () => ({
          historyId: '2200',
          history: [
            {
              id: '2150',
              labelsAdded: [{ message: { id: 'msg_resync' }, labelIds: ['INBOX'] }],
            },
          ],
        })),
      },
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    const event = await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_resync');
    expect(
      await db.prisma.auditEvent.count({
        where: {
          organizationId: org,
          communicationEventId: event!.id,
          action: 'email_intelligence.attention_recognized',
        },
      }),
    ).toBe(1);
  });

  it('syncs a message when an allow-listed label is added after arrival', async () => {
    process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = 'true';
    process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV] = 'Label_craigslist';
    const result = await runOwnerGmailSync(ctx('req_ei_later_label'), {
      gmailClient: {
        getAttachment: vi.fn() as GmailApiClient['getAttachment'],
        sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
        getProfile: vi.fn(),
        listHistory: vi.fn(async () => ({
          historyId: '2100',
          history: [
            {
              id: '2050',
              labelsAdded: [{ message: { id: 'msg_later_label' }, labelIds: ['Label_craigslist'] }],
            },
          ],
        })),
        getMessage: vi.fn(async () => gmailMessage('msg_later_label', ['Label_craigslist'])),
      },
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.eventsCreated).toBe(1);
    expect(
      await getCommunicationEventByProviderMessageId(db.prisma, org, 'msg_later_label'),
    ).not.toBeNull();
  });

  it('does not sync a later non-Inbox label change when EI is disabled', async () => {
    process.env[EMAIL_INTELLIGENCE_LABEL_ALLOWLIST_ENV] = 'Label_craigslist';
    const getMessage = vi.fn(async () => gmailMessage('msg_later_off', ['Label_craigslist']));
    const result = await runOwnerGmailSync(ctx('req_ei_later_off'), {
      gmailClient: {
        getAttachment: vi.fn() as GmailApiClient['getAttachment'],
        sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
        getProfile: vi.fn(),
        listHistory: vi.fn(async () => ({
          historyId: '2100',
          history: [
            {
              id: '2050',
              labelsAdded: [{ message: { id: 'msg_later_off' }, labelIds: ['Label_craigslist'] }],
            },
          ],
        })),
        getMessage,
      },
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });
    expect(result.run.eventsCreated).toBe(0);
    expect(getMessage).not.toHaveBeenCalled();
  });

  it('writes one recognition audit per created attention row across history pages', async () => {
    process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = 'true';
    const pageOneIds = ['msg_audit_p1_a', 'msg_audit_p1_b', 'msg_audit_p1_c'];
    const pageTwoIds = ['msg_audit_p2_a', 'msg_audit_p2_b', 'msg_audit_p2_c', 'msg_audit_p2_d'];
    const gmailClient: GmailApiClient = {
      getAttachment: vi.fn() as GmailApiClient['getAttachment'],
      sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
      getProfile: vi.fn(),
      listHistory: vi.fn(async ({ pageToken }) => {
        if (!pageToken) {
          return {
            historyId: '2299',
            nextPageToken: 'audit_page_2',
            history: [
              {
                id: '2050',
                messagesAdded: pageOneIds.map((id) => ({ message: { id } })),
              },
            ],
          };
        }
        return {
          historyId: '2300',
          history: [
            {
              id: '2250',
              messagesAdded: pageTwoIds.map((id) => ({ message: { id } })),
            },
          ],
        };
      }),
      getMessage: vi.fn(async ({ messageId }) => gmailMessage(messageId, ['INBOX'])),
    };

    const result = await runOwnerGmailSync(ctx('req_ei_audit_pages'), {
      gmailClient,
      getAccessToken: vi.fn(async () => 'access_token_memory_only'),
    });

    expect(result.run.outcome).toBe('succeeded');
    expect(result.run.eventsCreated).toBe(pageOneIds.length + pageTwoIds.length);

    const events = await db.prisma.communicationEvent.findMany({
      where: {
        organizationId: org,
        providerMessageId: { in: [...pageOneIds, ...pageTwoIds] },
      },
      select: { id: true },
    });
    const eventIds = events.map((event) => event.id);
    const attentionCount = await db.prisma.emailAttention.count({
      where: { organizationId: org, communicationEventId: { in: eventIds } },
    });
    const audits = await db.prisma.auditEvent.findMany({
      where: {
        organizationId: org,
        action: 'email_intelligence.attention_recognized',
        communicationEventId: { in: eventIds },
      },
      select: { id: true, communicationEventId: true },
    });
    expect(eventIds).toHaveLength(pageOneIds.length + pageTwoIds.length);
    expect(attentionCount).toBe(eventIds.length);
    expect(audits).toHaveLength(attentionCount);
    expect(new Set(audits.map((audit) => audit.id)).size).toBe(audits.length);
    expect(new Set(audits.map((audit) => audit.communicationEventId)).size).toBe(audits.length);
  });
});
