// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOrganizationId, asOwnerId, GMAIL_READONLY_SCOPE, ownerActor } from '@aicaa/domain';
import { persistGmailConnectionTransaction } from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';
import { CIPHERTEXT_PURPOSE, encryptToken } from '@/lib/gmail/token-encryption';
import { runOwnerGmailSync } from '@/lib/gmail/sync-engine';
import type { GmailApiClient } from '@/lib/gmail/gmail-api-client';

const org = 'org_excerpt_enforce';
const owner = ownerActor(asOwnerId('owner_excerpt_enforce'), asOrganizationId(org));
const now = '2026-12-22T12:00:00.000Z';
const accountId = 'cacct_excerpt_enforce';

const material = {
  key: Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'hex'),
  version: '1',
};

let db: TestDatabase;

describe('excerpt retention enforcement on Owner Gmail sync', () => {
  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    clearDbTestRuntime();
    await db.close();
  });

  beforeEach(async () => {
    installDbTestRuntime(db.prisma);
    await persistGmailConnectionTransaction({
      db: db.prisma,
      organizationId: org,
      accountId,
      emailAddress: 'owner@example.com',
      externalAccountId: 'google-sub-excerpt',
      connectedAt: now,
      credential: {
        id: 'gcred_excerpt_enforce',
        encryptedRefreshToken: encryptToken(
          'rt_excerpt_enforce',
          CIPHERTEXT_PURPOSE.GMAIL_REFRESH_TOKEN,
          material,
        ),
        grantedScopes: GMAIL_READONLY_SCOPE,
        encryptionKeyVersion: '1',
      },
      audit: {
        id: `audit_excerpt_${Date.now()}`,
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
      data: { historyId: '1000', historyState: 'valid', status: 'connected' },
    });
    await db.prisma.communicationEvent.create({
      data: {
        id: 'cevt_enforce_expired',
        organizationId: org,
        accountId,
        sourceType: 'gmail',
        providerMessageId: 'msg_enforce_expired',
        providerThreadId: 'thread_enforce',
        dedupeKey: 'gmail:msg_enforce_expired',
        fromAddress: 'sender@example.com',
        toAddresses: ['owner@example.com'],
        subject: 'Old',
        snippet: 'old',
        labelIds: ['INBOX'],
        hasAttachments: false,
        attachmentMetadata: [],
        internalDate: new Date('2026-12-01T21:50:00.000Z'),
        receivedAt: new Date('2026-12-01T21:50:00.000Z'),
        status: 'active',
      },
    });
    await db.prisma.temporaryCommunicationExcerpt.create({
      data: {
        id: 'tcex_enforce_expired',
        organizationId: org,
        communicationEventId: 'cevt_enforce_expired',
        content: 'should be purged',
        byteLength: 16,
        purgeAt: new Date('2026-12-08T21:50:00.000Z'),
      },
    });
  });

  it('purges expired excerpts during Owner sync without a new scheduler', async () => {
    const gmailClient: GmailApiClient = {
      getAttachment: vi.fn() as GmailApiClient['getAttachment'],
      sendRawMessage: vi.fn() as GmailApiClient['sendRawMessage'],
      getProfile: vi.fn(),
      listHistory: vi.fn(async () => ({ historyId: '1000', history: [] })),
      getMessage: vi.fn(),
    };
    await runOwnerGmailSync(
      { owner, db: db.prisma, now, requestId: 'req_excerpt_enforce' },
      { gmailClient, getAccessToken: vi.fn(async () => 'token') },
    );
    const excerpt = await db.prisma.temporaryCommunicationExcerpt.findUnique({
      where: { id: 'tcex_enforce_expired' },
    });
    expect(excerpt?.content).toBe('');
    expect(excerpt?.purgedAt).not.toBeNull();
  });
});
