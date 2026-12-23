// @vitest-environment node
/**
 * Email Intelligence PR2 review list, decisions, history, attachments, and flag-off gates.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asCommunicationEventId,
  asOrganizationId,
  asOwnerId,
  asRecipientId,
  ownerActor,
  type ParsedGmailMessageFixture,
} from '@aicaa/domain';
import {
  createOrUpdatePendingCommunicationAccount,
  createRecipient,
  persistConnectedCommunicationAccount,
  purgeTemporaryCommunicationExcerpt,
  upsertCommunicationEvent,
  upsertEmailAttentionRecognition,
  upsertTemporaryCommunicationExcerpt,
} from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';
import { getAuthenticatedOwner } from '@/lib/auth/require-owner';
import { GET as listGmailIntake } from '@/app/api/v1/gmail/intake/route';
import { GET as listEiReview } from '@/app/api/v1/gmail/intelligence/review/route';
import { POST as createEiDecision } from '@/app/api/v1/gmail/intelligence/decisions/route';
import { POST as correctClassification } from '@/app/api/v1/gmail/intelligence/corrections/route';
import { GET as listEiHistory } from '@/app/api/v1/gmail/intelligence/review/[eventId]/history/route';
import { GET as listEiAttachments } from '@/app/api/v1/gmail/intelligence/review/[eventId]/attachments/route';
import { GET as streamEiAttachment } from '@/app/api/v1/gmail/intelligence/review/[eventId]/attachments/[attachmentId]/route';
import { ENABLE_GMAIL_REVIEW_ENV } from '@/lib/gmail/review-release-config';
import { ENABLE_EMAIL_INTELLIGENCE_ENV } from '@/lib/gmail/email-intelligence-config';
import {
  listOwnerEmailIntelligenceAttachments,
  streamOwnerEmailIntelligenceAttachment,
} from '@/lib/gmail/email-intelligence-review-service';

vi.mock('@/lib/auth/require-owner', () => ({
  getAuthenticatedOwner: vi.fn(),
}));

const ORG = 'org_ei_review';
const OTHER_ORG = 'org_ei_review_other';
const OWNER_ID = 'owner_ei_review';
const now = new Date().toISOString();
const futurePurge = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

const owner = ownerActor(asOwnerId(OWNER_ID), asOrganizationId(ORG));
const otherOwner = ownerActor(asOwnerId('owner_ei_review_other'), asOrganizationId(OTHER_ORG));

let db: TestDatabase;

function message(
  overrides: Partial<ParsedGmailMessageFixture> &
    Pick<ParsedGmailMessageFixture, 'eventId' | 'providerMessageId'>,
): ParsedGmailMessageFixture {
  return {
    providerThreadId: 'thread_ei_review',
    internalDate: now,
    receivedAt: now,
    fromAddress: 'pat@example.com',
    toAddresses: ['owner@acme.example'],
    subject: 'Lease renewal',
    snippet: 'Please review',
    labelIds: ['INBOX'],
    hasAttachments: false,
    attachmentMetadata: [],
    ...overrides,
  };
}

async function seedAccount(organizationId: string, accountId: string): Promise<void> {
  await createOrUpdatePendingCommunicationAccount(db.prisma, {
    organizationId,
    accountId,
    emailAddress: `${organizationId}@acme.example`,
    externalAccountId: `google-${accountId}`,
  });
  await persistConnectedCommunicationAccount(db.prisma, {
    organizationId,
    accountId,
    emailAddress: `${organizationId}@acme.example`,
    externalAccountId: `google-${accountId}`,
    connectedAt: now,
    historyId: 'hist_ei_review',
  });
}

async function seedEvent(input: {
  organizationId: string;
  accountId: string;
  eventId: string;
  providerMessageId: string;
  extras?: Partial<ParsedGmailMessageFixture>;
  category?: 'clients' | 'tenants' | 'vendors' | 'office_industry';
  attentionLevel?: 'urgent' | 'relevant' | 'other';
}): Promise<void> {
  await upsertCommunicationEvent(db.prisma, {
    organizationId: input.organizationId,
    accountId: input.accountId,
    message: message({
      eventId: asCommunicationEventId(input.eventId),
      providerMessageId: input.providerMessageId,
      ...input.extras,
    }),
    persistPolicy: { additionalLabelIds: ['Label_craigslist'] },
  });
  await upsertTemporaryCommunicationExcerpt(db.prisma, {
    organizationId: input.organizationId,
    communicationEventId: input.eventId,
    excerptId: `ex_${input.eventId}`,
    content: `Excerpt for ${input.eventId}`,
    purgeAt: futurePurge,
  });
  await upsertEmailAttentionRecognition(db.prisma, {
    organizationId: input.organizationId,
    communicationEventId: input.eventId,
    communicationAccountId: input.accountId,
    providerThreadId: input.extras?.providerThreadId ?? 'thread_ei_review',
    category: input.category ?? 'tenants',
    attentionLevel: input.attentionLevel ?? 'relevant',
    recognizedAt: now,
  });
}

function authOwner(actor = owner) {
  vi.mocked(getAuthenticatedOwner).mockResolvedValue({
    user: { id: actor.ownerId } as never,
    actor,
    session: {
      ownerId: actor.ownerId,
      organizationId: actor.organizationId,
      role: 'owner',
      displayName: 'Owner',
    },
  });
}

describe('Email Intelligence review surfaces', () => {
  const originalEi = process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
  const originalS7 = process.env[ENABLE_GMAIL_REVIEW_ENV];
  const originalAllowlist = process.env.EMAIL_INTELLIGENCE_LABEL_ALLOWLIST;

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccount(ORG, 'acct_ei_review');
    await seedAccount(OTHER_ORG, 'acct_ei_review_other');
    await createRecipient(db.prisma, {
      organizationId: ORG,
      recipient: {
        id: asRecipientId('rcp_ei_review'),
        displayName: 'Pat Client',
        email: 'pat@example.com',
        relationshipLabel: 'tenant',
        active: true,
      },
    });
  });

  afterAll(async () => {
    clearDbTestRuntime();
    await db.close();
    if (originalEi === undefined) delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    else process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = originalEi;
    if (originalS7 === undefined) delete process.env[ENABLE_GMAIL_REVIEW_ENV];
    else process.env[ENABLE_GMAIL_REVIEW_ENV] = originalS7;
    if (originalAllowlist === undefined) delete process.env.EMAIL_INTELLIGENCE_LABEL_ALLOWLIST;
    else process.env.EMAIL_INTELLIGENCE_LABEL_ALLOWLIST = originalAllowlist;
  });

  beforeEach(async () => {
    process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = 'true';
    process.env[ENABLE_GMAIL_REVIEW_ENV] = 'true';
    process.env.EMAIL_INTELLIGENCE_LABEL_ALLOWLIST = 'Label_craigslist';
    installDbTestRuntime(db.prisma);
    vi.mocked(getAuthenticatedOwner).mockReset();
    authOwner();
    await db.prisma.auditEvent.deleteMany();
    await db.prisma.emailAttention.deleteMany();
    await db.prisma.temporaryCommunicationExcerpt.deleteMany();
    await db.prisma.communicationEvent.deleteMany();
  });

  afterEach(() => {
    clearDbTestRuntime();
  });

  it('returns 404 for EI routes before auth when the EI flag is off', async () => {
    delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    vi.mocked(getAuthenticatedOwner).mockResolvedValue(null);
    const review = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    const decision = await createEiDecision(
      new Request('http://localhost/api/v1/gmail/intelligence/decisions', {
        method: 'POST',
        body: JSON.stringify({ communicationEventId: 'evt', decision: 'keep' }),
      }),
    );
    expect(review.status).toBe(404);
    expect(decision.status).toBe(404);
    expect(getAuthenticatedOwner).not.toHaveBeenCalled();
  });

  it('keeps S7 intake Inbox-only and unchanged when EI is off', async () => {
    delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_inbox',
      providerMessageId: 'msg_inbox',
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_label',
      providerMessageId: 'msg_label',
      extras: { labelIds: ['Label_craigslist'], providerThreadId: 'thread_label' },
    });
    const res = await listGmailIntake(new Request('http://localhost/api/v1/gmail/intake'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((item: { id: string }) => item.id)).toEqual(['evt_inbox']);
    expect(body.items[0]).toEqual({
      id: 'evt_inbox',
      fromAddress: 'pat@example.com',
      subject: 'Lease renewal',
      snippet: 'Please review',
      receivedAt: expect.any(String),
    });
  });

  it('lists Inbox and allow-listed non-Inbox conversations with category and level', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_inbox',
      providerMessageId: 'msg_inbox',
      attentionLevel: 'urgent',
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_label',
      providerMessageId: 'msg_label',
      extras: {
        labelIds: ['Label_craigslist'],
        providerThreadId: 'thread_label',
        subject: 'Filtered listing',
      },
      category: 'clients',
    });
    await seedEvent({
      organizationId: OTHER_ORG,
      accountId: 'acct_ei_review_other',
      eventId: 'evt_other',
      providerMessageId: 'msg_other',
    });

    const res = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((item: { id: string }) => item.id).sort()).toEqual([
      'evt_inbox',
      'evt_label',
    ]);
    const inbox = body.items.find((item: { id: string }) => item.id === 'evt_inbox');
    expect(inbox.attentionLevel).toBe('urgent');
    expect(inbox.category).toBe('tenants');
    expect(inbox.inboxEligible).toBe(true);
    const labeled = body.items.find((item: { id: string }) => item.id === 'evt_label');
    expect(labeled.inboxEligible).toBe(false);
    expect(JSON.stringify(body)).not.toContain('Excerpt for');
    expect(JSON.stringify(body)).not.toContain(OTHER_ORG);
  });

  it('does not show the same conversation twice and resurfaces Later after laterUntil', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_dup',
      providerMessageId: 'msg_dup',
    });
    const first = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await first.json()).items).toHaveLength(1);
    const second = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await second.json()).items).toHaveLength(0);

    const laterUntil = new Date(Date.now() + 60_000).toISOString();
    const later = await createEiDecision(
      new Request('http://localhost/api/v1/gmail/intelligence/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          communicationEventId: 'evt_dup',
          decision: 'later',
          laterUntil,
        }),
      }),
    );
    expect(later.status).toBe(200);
    const hidden = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await hidden.json()).items).toHaveLength(0);

    await db.prisma.emailAttention.update({
      where: {
        organizationId_communicationEventId: {
          organizationId: ORG,
          communicationEventId: 'evt_dup',
        },
      },
      data: { laterUntil: new Date(Date.now() - 60_000) },
    });
    const resurfaced = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await resurfaced.json()).items.map((item: { id: string }) => item.id)).toEqual([
      'evt_dup',
    ]);
  });

  it('hides non-professional Other mail from the main review list and keeps the stored record', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_professional',
      providerMessageId: 'msg_professional',
      extras: { providerThreadId: 'thread_professional' },
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_newsletter',
      providerMessageId: 'msg_newsletter',
      extras: {
        providerThreadId: 'thread_newsletter',
        fromAddress: 'news@example.net',
        subject: 'Weekly digest',
        snippet: 'This week in the neighborhood',
        labelIds: ['INBOX', 'CATEGORY_PROMOTIONS'],
      },
      category: 'office_industry',
      attentionLevel: 'other',
    });
    await db.prisma.emailAttention.update({
      where: {
        organizationId_communicationEventId: {
          organizationId: ORG,
          communicationEventId: 'evt_professional',
        },
      },
      data: { attentionLevel: 'other' },
    });

    const res = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((item: { id: string }) => item.id)).toEqual(['evt_professional']);
    expect(body.items[0].attentionLevel).toBe('other');
    const stored = await db.prisma.emailAttention.findUnique({
      where: {
        organizationId_communicationEventId: {
          organizationId: ORG,
          communicationEventId: 'evt_newsletter',
        },
      },
    });
    expect(stored?.attentionLevel).toBe('other');
    expect(stored?.state).toBe('open');
  });

  it('resurfaces a Later conversation when a newer thread message arrives before laterUntil', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_later_old',
      providerMessageId: 'msg_later_old',
      extras: { providerThreadId: 'thread_later_new' },
    });
    await listEiReview(new Request('http://localhost/api/v1/gmail/intelligence/review'));
    const laterUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const later = await createEiDecision(
      new Request('http://localhost/api/v1/gmail/intelligence/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          communicationEventId: 'evt_later_old',
          decision: 'later',
          laterUntil,
        }),
      }),
    );
    expect(later.status).toBe(200);
    const hidden = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await hidden.json()).items).toHaveLength(0);

    const newer = new Date(Date.now() + 5_000).toISOString();
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_later_new',
      providerMessageId: 'msg_later_new',
      extras: {
        providerThreadId: 'thread_later_new',
        receivedAt: newer,
        internalDate: newer,
      },
    });
    const resurfaced = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await resurfaced.json()).items.map((item: { id: string }) => item.id)).toEqual([
      'evt_later_new',
    ]);
  });

  it('keeps Dismiss hidden and resurfaces a thread when a new message arrives', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_old',
      providerMessageId: 'msg_old',
    });
    await listEiReview(new Request('http://localhost/api/v1/gmail/intelligence/review'));
    const dismiss = await createEiDecision(
      new Request('http://localhost/api/v1/gmail/intelligence/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ communicationEventId: 'evt_old', decision: 'dismiss' }),
      }),
    );
    expect(dismiss.status).toBe(200);
    const hidden = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await hidden.json()).items).toHaveLength(0);

    const newer = new Date(Date.now() + 5_000).toISOString();
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_new',
      providerMessageId: 'msg_new',
      extras: { receivedAt: newer, internalDate: newer },
    });
    const resurfaced = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect((await resurfaced.json()).items.map((item: { id: string }) => item.id)).toEqual([
      'evt_new',
    ]);
  });

  it('still lists outstanding and deferred items after more than 250 newer dismissed records', async () => {
    const older = new Date(Date.now() - 60_000).toISOString();
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_open_old',
      providerMessageId: 'msg_open_old',
      extras: {
        providerThreadId: 'thread_open_old',
        receivedAt: older,
        internalDate: older,
        subject: 'Outstanding lease',
      },
    });
    await db.prisma.emailAttention.update({
      where: {
        organizationId_communicationEventId: {
          organizationId: ORG,
          communicationEventId: 'evt_open_old',
        },
      },
      data: { recognizedAt: new Date(older) },
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_later_old',
      providerMessageId: 'msg_later_old',
      extras: {
        providerThreadId: 'thread_later_old',
        receivedAt: older,
        internalDate: older,
        subject: 'Deferred invoice',
      },
    });
    await db.prisma.emailAttention.update({
      where: {
        organizationId_communicationEventId: {
          organizationId: ORG,
          communicationEventId: 'evt_later_old',
        },
      },
      data: {
        recognizedAt: new Date(older),
        state: 'later',
        laterUntil: new Date(Date.now() - 1_000),
      },
    });

    for (let index = 0; index < 250; index += 1) {
      const eventId = `evt_dismiss_${index}`;
      await seedEvent({
        organizationId: ORG,
        accountId: 'acct_ei_review',
        eventId,
        providerMessageId: `msg_dismiss_${index}`,
        extras: {
          providerThreadId: `thread_dismiss_${index}`,
          subject: `Dismissed ${index}`,
        },
      });
      await db.prisma.emailAttention.update({
        where: {
          organizationId_communicationEventId: {
            organizationId: ORG,
            communicationEventId: eventId,
          },
        },
        data: { state: 'dismiss' },
      });
    }

    const listed = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review?limit=100'),
    );
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((item) => item.id).sort()).toEqual(['evt_later_old', 'evt_open_old']);
  }, 20_000);

  it('keeps outstanding and Later items visible after the excerpt purge', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_purged_open',
      providerMessageId: 'msg_purged_open',
      extras: { providerThreadId: 'thread_purged_open', subject: 'Still outstanding' },
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_purged_later',
      providerMessageId: 'msg_purged_later',
      extras: { providerThreadId: 'thread_purged_later', subject: 'Still deferred' },
    });
    await db.prisma.emailAttention.update({
      where: {
        organizationId_communicationEventId: {
          organizationId: ORG,
          communicationEventId: 'evt_purged_later',
        },
      },
      data: { state: 'later', laterUntil: new Date(Date.now() - 1_000) },
    });
    await purgeTemporaryCommunicationExcerpt(db.prisma, ORG, 'evt_purged_open', now);
    await purgeTemporaryCommunicationExcerpt(db.prisma, ORG, 'evt_purged_later', now);
    const listed = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review'),
    );
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as {
      items: Array<{
        id: string;
        fromAddress: string;
        subject: string | null;
        snippet: string | null;
        state: string;
      }>;
    };
    expect(body.items.map((item) => item.id).sort()).toEqual([
      'evt_purged_later',
      'evt_purged_open',
    ]);
    const open = body.items.find((item) => item.id === 'evt_purged_open');
    expect(open?.fromAddress).toBe('pat@example.com');
    expect(open?.subject).toBe('Still outstanding');
    expect(open?.snippet).toBe('Please review');
    expect(open?.state).toBe('open');
    const stored = await db.prisma.emailAttention.findFirst({
      where: { organizationId: ORG, communicationEventId: 'evt_purged_open' },
    });
    expect(stored?.state).toBe('open');
  });

  it('records Keep with a minimized audit note and no subject or snippet', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_keep',
      providerMessageId: 'msg_keep',
    });
    const res = await createEiDecision(
      new Request('http://localhost/api/v1/gmail/intelligence/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ communicationEventId: 'evt_keep', decision: 'keep' }),
      }),
    );
    expect(res.status).toBe(200);
    const audits = await db.prisma.auditEvent.findMany({
      where: { organizationId: ORG, action: 'email_intelligence.attention_keep' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.note).toContain('ei_attention');
    expect(audits[0]?.note).toContain('"previousState":"open"');
    expect(audits[0]?.note).not.toContain('Lease renewal');
    expect(audits[0]?.note).not.toContain('Please review');
  });

  it('records Later previous state and laterUntil without message text', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_later_audit',
      providerMessageId: 'msg_later_audit',
    });
    const laterUntil = new Date(Date.now() + 60_000).toISOString();
    const res = await createEiDecision(
      new Request('http://localhost/api/v1/gmail/intelligence/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          communicationEventId: 'evt_later_audit',
          decision: 'later',
          laterUntil,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const audit = await db.prisma.auditEvent.findFirst({
      where: { organizationId: ORG, action: 'email_intelligence.attention_later' },
    });
    expect(audit?.note).toContain('"previousState":"open"');
    expect(audit?.note).toContain(laterUntil);
    expect(audit?.note).not.toContain('Lease renewal');
  });

  it('keeps an Owner category correction across later re-recognition', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_corr_keep',
      providerMessageId: 'msg_corr_keep',
    });
    const corrected = await correctClassification(
      new Request('http://localhost/api/v1/gmail/intelligence/corrections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          communicationEventId: 'evt_corr_keep',
          category: 'clients',
          attentionLevel: 'urgent',
        }),
      }),
    );
    expect(corrected.status).toBe(200);
    await upsertEmailAttentionRecognition(db.prisma, {
      organizationId: ORG,
      communicationEventId: 'evt_corr_keep',
      communicationAccountId: 'acct_ei_review',
      providerThreadId: 'thread_ei_review',
      category: 'tenants',
      attentionLevel: 'relevant',
      recognizedAt: new Date().toISOString(),
    });
    const row = await db.prisma.emailAttention.findFirst({
      where: { organizationId: ORG, communicationEventId: 'evt_corr_keep' },
    });
    expect(row?.category).toBe('clients');
    expect(row?.attentionLevel).toBe('urgent');
    expect(row?.state).toBe('open');
  });

  it('returns stored thread history and omits purged excerpt bodies', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_h1',
      providerMessageId: 'msg_h1',
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_h2',
      providerMessageId: 'msg_h2',
      extras: { subject: 'Follow up' },
    });
    await purgeTemporaryCommunicationExcerpt(db.prisma, ORG, 'evt_h1', now);

    const res = await listEiHistory(
      new Request('http://localhost/api/v1/gmail/intelligence/review/evt_h2/history'),
      { params: Promise.resolve({ eventId: 'evt_h2' }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages).toHaveLength(2);
    const purged = body.messages.find((item: { id: string }) => item.id === 'evt_h1');
    expect(purged.excerptAvailable).toBe(false);
    expect(purged.excerpt).toBeNull();
    const live = body.messages.find((item: { id: string }) => item.id === 'evt_h2');
    expect(live.excerpt).toBe('Excerpt for evt_h2');
  });

  it('refuses history and attachments for another organization', async () => {
    await seedEvent({
      organizationId: OTHER_ORG,
      accountId: 'acct_ei_review_other',
      eventId: 'evt_theirs',
      providerMessageId: 'msg_theirs',
    });
    const history = await listEiHistory(
      new Request('http://localhost/api/v1/gmail/intelligence/review/evt_theirs/history'),
      { params: Promise.resolve({ eventId: 'evt_theirs' }) },
    );
    const attachments = await listEiAttachments(
      new Request('http://localhost/api/v1/gmail/intelligence/review/evt_theirs/attachments'),
      { params: Promise.resolve({ eventId: 'evt_theirs' }) },
    );
    expect(history.status).toBe(404);
    expect(attachments.status).toBe(404);
  });

  it('does not call Gmail when stored metadata confirms the message has no attachments', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_no_att',
      providerMessageId: 'msg_no_att',
    });
    const getMessage = vi.fn(async () => {
      throw new Error('live attachment list must not run');
    });
    const listed = await listOwnerEmailIntelligenceAttachments(
      { owner, db: db.prisma, now, requestId: 'req_ei_no_att' },
      'evt_no_att',
      { getAccessToken: async () => 'token', getMessage },
    );
    expect(listed).toEqual([]);
    expect(getMessage).not.toHaveBeenCalled();
  });

  it('lists and streams an authorized attachment and refuses a foreign attachment id', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_att',
      providerMessageId: 'msg_att',
      extras: { hasAttachments: true, attachmentMetadata: [{ filename: 'note.txt' }] },
    });
    const ctx = {
      owner,
      db: db.prisma,
      now,
      requestId: 'req_ei_att',
    };
    const getMessage = vi.fn(async () => ({
      id: 'msg_att',
      payload: {
        parts: [
          {
            filename: 'note.txt',
            mimeType: 'text/plain',
            body: { attachmentId: 'att_ok', size: 5 },
          },
        ],
      },
    }));
    const getAttachment = vi.fn(async () => ({
      data: Buffer.from('hello').toString('base64url'),
      size: 5,
    }));
    const listed = await listOwnerEmailIntelligenceAttachments(ctx, 'evt_att', {
      getAccessToken: async () => 'token',
      getMessage,
    });
    expect(listed).toEqual([
      { attachmentId: 'att_ok', filename: 'note.txt', mimeType: 'text/plain', sizeBytes: 5 },
    ]);
    const streamed = await streamOwnerEmailIntelligenceAttachment(ctx, 'evt_att', 'att_ok', {
      getAccessToken: async () => 'token',
      getMessage,
      getAttachment,
    });
    expect(streamed.bytes.toString('utf8')).toBe('hello');
    await expect(
      streamOwnerEmailIntelligenceAttachment(ctx, 'evt_att', 'att_other', {
        getAccessToken: async () => 'token',
        getMessage,
        getAttachment,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('lists conversations with a constant query shape, pagination, and thread counts', async () => {
    const older = new Date(Date.now() - 20_000).toISOString();
    const newer = new Date(Date.now() - 5_000).toISOString();
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_thread_old',
      providerMessageId: 'msg_thread_old',
      extras: {
        providerThreadId: 'thread_counted',
        receivedAt: older,
        internalDate: older,
        subject: 'First lease note',
      },
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_thread_new',
      providerMessageId: 'msg_thread_new',
      extras: {
        providerThreadId: 'thread_counted',
        receivedAt: newer,
        internalDate: newer,
        subject: 'Follow-up lease note',
        hasAttachments: true,
        attachmentMetadata: [{ filename: 'lease.pdf' }],
      },
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_page_a',
      providerMessageId: 'msg_page_a',
      extras: {
        providerThreadId: 'thread_page_a',
        receivedAt: new Date(Date.now() - 3_000).toISOString(),
        subject: 'Page A',
      },
    });
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_page_b',
      providerMessageId: 'msg_page_b',
      extras: {
        providerThreadId: 'thread_page_b',
        receivedAt: new Date(Date.now() - 1_000).toISOString(),
        subject: 'Page B',
      },
    });

    const first = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review?limit=2'),
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      items: Array<{
        id: string;
        fromAddress: string;
        subject: string | null;
        snippet: string | null;
        receivedAt: string;
        category: string;
        attentionLevel: string;
        state: string;
        laterUntil: string | null;
        inboxEligible: boolean;
        hasAttachments: boolean;
        threadMessageCount: number;
      }>;
      nextCursor: string | null;
      sendingEnabled: boolean;
    };
    expect(firstBody.items.map((item) => item.id)).toEqual(['evt_page_b', 'evt_page_a']);
    expect(firstBody.nextCursor).toEqual(expect.any(String));
    expect(firstBody.sendingEnabled).toEqual(expect.any(Boolean));
    expect(firstBody.items[0]).toEqual({
      id: 'evt_page_b',
      fromAddress: 'pat@example.com',
      subject: 'Page B',
      snippet: 'Please review',
      receivedAt: expect.any(String),
      category: 'tenants',
      attentionLevel: 'relevant',
      state: 'open',
      laterUntil: null,
      inboxEligible: true,
      hasAttachments: false,
      threadMessageCount: 1,
    });
    const shownPage = await db.prisma.emailAttention.findMany({
      where: {
        organizationId: ORG,
        communicationEventId: { in: ['evt_page_a', 'evt_page_b'] },
      },
    });
    expect(shownPage.every((row) => row.firstShownAt != null && row.lastShownAt != null)).toBe(
      true,
    );
    const unshownHead = await db.prisma.emailAttention.findFirst({
      where: { organizationId: ORG, communicationEventId: 'evt_thread_new' },
    });
    expect(unshownHead?.firstShownAt).toBeNull();

    const remaining = await listEiReview(
      new Request('http://localhost/api/v1/gmail/intelligence/review?limit=2'),
    );
    expect(remaining.status).toBe(200);
    const remainingBody = (await remaining.json()) as {
      items: Array<{ id: string; threadMessageCount: number; hasAttachments: boolean }>;
      nextCursor: string | null;
    };
    expect(remainingBody.items.map((item) => item.id)).toEqual(['evt_thread_new']);
    expect(remainingBody.items[0]?.threadMessageCount).toBe(2);
    expect(remainingBody.items[0]?.hasAttachments).toBe(true);
    expect(remainingBody.nextCursor).toBeNull();

    const paged = await listEiReview(
      new Request(
        `http://localhost/api/v1/gmail/intelligence/review?limit=1&cursor=${encodeURIComponent(firstBody.nextCursor!)}`,
      ),
    );
    expect(paged.status).toBe(200);
  });

  it('refuses attachment streaming for another owner organization', async () => {
    await seedEvent({
      organizationId: ORG,
      accountId: 'acct_ei_review',
      eventId: 'evt_att',
      providerMessageId: 'msg_att',
    });
    authOwner(otherOwner);
    const res = await streamEiAttachment(
      new Request('http://localhost/api/v1/gmail/intelligence/review/evt_att/attachments/att_ok'),
      { params: Promise.resolve({ eventId: 'evt_att', attachmentId: 'att_ok' }) },
    );
    expect(res.status).toBe(404);
  });
});
