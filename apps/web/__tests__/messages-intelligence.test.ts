// @vitest-environment node
/**
 * Messages Intelligence automatic intake, shared attention, and containment gates.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOrganizationId, asOwnerId, asRecipientId, ownerActor } from '@aicaa/domain';
import { createRecipient } from '@aicaa/db';
import { createTestDatabase, type TestDatabase } from '@aicaa/db/testing';
import { clearDbTestRuntime, installDbTestRuntime } from './helpers/db-test-runtime';
import { getAuthenticatedOwner } from '@/lib/auth/require-owner';
import { POST as createIntake } from '@/app/api/v1/messages/intake/route';
import { GET as listAttention } from '@/app/api/v1/attention/communications/route';
import { POST as decideAttention } from '@/app/api/v1/attention/communications/decisions/route';
import { ENABLE_MESSAGES_INTELLIGENCE_ENV } from '@/lib/messages/intelligence-config';
import { ENABLE_EMAIL_INTELLIGENCE_ENV } from '@/lib/gmail/email-intelligence-config';

vi.mock('@/lib/auth/require-owner', () => ({
  getAuthenticatedOwner: vi.fn(),
}));

const ORG = 'org_mi_intake';
const OWNER_ID = 'owner_mi_intake';
const owner = ownerActor(asOwnerId(OWNER_ID), asOrganizationId(ORG));
const OBSERVED_AT = '2026-12-22T12:00:00.000Z';

let db: TestDatabase;
let keySeq = 0;

function nextKey(): string {
  keySeq += 1;
  return `messages-intake-${String(keySeq).padStart(4, '0')}`;
}

function authOwner() {
  vi.mocked(getAuthenticatedOwner).mockResolvedValue({
    user: { id: owner.ownerId } as never,
    actor: owner,
    session: {
      ownerId: owner.ownerId,
      organizationId: owner.organizationId,
      role: 'owner',
      displayName: 'Owner',
    },
  });
}

function intakeRequest(body: unknown, key = nextKey()): Request {
  return new Request('http://localhost/api/v1/messages/intake', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify(body),
  });
}

function eligibleBody(overrides: Record<string, unknown> = {}) {
  return {
    sourceOccurrenceId: '0|com.google.android.apps.messaging|1|null|0',
    selectedText: 'Tenant in Unit 304 reports a water leak',
    observedAt: OBSERVED_AT,
    senderLabel: 'Pat Tenant',
    senderPhone: '555-555-0100',
    ...overrides,
  };
}

describe('Messages Intelligence automatic intake', () => {
  const originalMi = process.env[ENABLE_MESSAGES_INTELLIGENCE_ENV];
  const originalEi = process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];

  beforeAll(async () => {
    db = await createTestDatabase();
    await createRecipient(db.prisma, {
      organizationId: ORG,
      recipient: {
        id: asRecipientId('rcp_mi_tenant'),
        displayName: 'Pat Tenant',
        email: 'pat.tenant@example.com',
        phone: '555-555-0100',
        relationshipLabel: 'tenant',
        active: true,
      },
    });
    await createRecipient(db.prisma, {
      organizationId: ORG,
      recipient: {
        id: asRecipientId('rcp_mi_family'),
        displayName: 'Alex Family',
        email: 'alex.family@example.com',
        phone: '555-555-0199',
        relationshipLabel: 'family',
        active: true,
      },
    });
  });

  afterAll(async () => {
    clearDbTestRuntime();
    await db.close();
    if (originalMi === undefined) delete process.env[ENABLE_MESSAGES_INTELLIGENCE_ENV];
    else process.env[ENABLE_MESSAGES_INTELLIGENCE_ENV] = originalMi;
    if (originalEi === undefined) delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
    else process.env[ENABLE_EMAIL_INTELLIGENCE_ENV] = originalEi;
  });

  beforeEach(async () => {
    process.env[ENABLE_MESSAGES_INTELLIGENCE_ENV] = 'true';
    delete process.env[ENABLE_EMAIL_INTELLIGENCE_ENV];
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

  it('returns 404 when the server flag is off', async () => {
    delete process.env[ENABLE_MESSAGES_INTELLIGENCE_ENV];
    const response = await createIntake(intakeRequest(eligibleBody()));
    expect(response.status).toBe(404);
    expect(await db.prisma.communicationEvent.count()).toBe(0);
  });

  it('persists an eligible professional text once and reuses it on retry', async () => {
    const first = await createIntake(intakeRequest(eligibleBody(), 'messages-intake-dup-0001'));
    expect(first.status).toBe(200);
    const firstJson = await first.json();
    expect(firstJson.accepted).toBe(true);
    expect(firstJson.duplicate).toBe(false);

    const second = await createIntake(intakeRequest(eligibleBody(), 'messages-intake-dup-0001'));
    expect(second.status).toBe(200);
    const secondJson = await second.json();
    expect(secondJson.accepted).toBe(true);
    expect(secondJson.duplicate).toBe(true);
    expect(secondJson.communicationEventId).toBe(firstJson.communicationEventId);

    expect(
      await db.prisma.communicationEvent.count({
        where: { organizationId: ORG, sourceType: 'google_messages' },
      }),
    ).toBe(1);
    expect(await db.prisma.temporaryCommunicationExcerpt.count()).toBe(1);
    expect(await db.prisma.emailAttention.count()).toBe(1);
    const excerpt = await db.prisma.temporaryCommunicationExcerpt.findFirst();
    expect(excerpt?.purgeAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('excludes OTP, financial, and known personal messages without storing them', async () => {
    const otp = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'otp-1',
          selectedText: 'Your verification code is 482910',
        }),
      ),
    );
    expect((await otp.json()).exclusionReason).toBe('otp_or_financial');

    const financial = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'fin-1',
          selectedText: 'Fraud alert: $450.00 charged to card ending 1234',
        }),
      ),
    );
    expect((await financial.json()).exclusionReason).toBe('otp_or_financial');

    const personal = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'personal-1',
          selectedText: 'Dinner at 6?',
          senderLabel: 'Alex Family',
          senderPhone: '555-555-0199',
        }),
      ),
    );
    expect((await personal.json()).exclusionReason).toBe('known_personal');
    expect(await db.prisma.communicationEvent.count()).toBe(0);
    expect(await db.prisma.temporaryCommunicationExcerpt.count()).toBe(0);
  });

  it('does not persist ambiguous unknown-sender messages', async () => {
    const response = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'ambiguous-1',
          selectedText: 'Dinner at 6?',
          senderLabel: 'Unknown',
          senderPhone: '555-555-0111',
        }),
      ),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).exclusionReason).toBe('not_professional');
    expect(await db.prisma.communicationEvent.count()).toBe(0);
    expect(await db.prisma.temporaryCommunicationExcerpt.count()).toBe(0);
  });

  it('hides Messages attention items when the server flag is turned off', async () => {
    const created = await createIntake(intakeRequest(eligibleBody()));
    expect(created.status).toBe(200);

    delete process.env[ENABLE_MESSAGES_INTELLIGENCE_ENV];
    const listed = await listAttention(
      new Request('http://localhost/api/v1/attention/communications'),
    );
    expect(listed.status).toBe(404);
    expect(await db.prisma.communicationEvent.count()).toBe(1);
  });

  it('lists the item in shared attention and records Keep, Later, and Dismiss', async () => {
    const created = await createIntake(intakeRequest(eligibleBody()));
    const eventId = (await created.json()).communicationEventId as string;

    const listed = await listAttention(
      new Request('http://localhost/api/v1/attention/communications'),
    );
    expect(listed.status).toBe(200);
    const page = await listed.json();
    expect(page.items).toHaveLength(1);
    expect(page.items[0].source).toBe('google_messages');
    expect(page.items[0].id).toBe(eventId);

    const keep = await decideAttention(
      new Request('http://localhost/api/v1/attention/communications/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ communicationEventId: eventId, decision: 'keep' }),
      }),
    );
    expect(keep.status).toBe(200);
    expect((await keep.json()).state).toBe('keep');

    const laterUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const later = await decideAttention(
      new Request('http://localhost/api/v1/attention/communications/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          communicationEventId: eventId,
          decision: 'later',
          laterUntil,
        }),
      }),
    );
    expect((await later.json()).state).toBe('later');

    const dismiss = await decideAttention(
      new Request('http://localhost/api/v1/attention/communications/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ communicationEventId: eventId, decision: 'dismiss' }),
      }),
    );
    expect((await dismiss.json()).state).toBe('dismiss');

    const after = await listAttention(
      new Request('http://localhost/api/v1/attention/communications'),
    );
    expect((await after.json()).items).toHaveLength(0);
  });

  it('treats distinct per-message occurrence ids as independent even with the same conversation key prefix', async () => {
    const conversationKey =
      '0|com.google.android.apps.messaging|2|com.google.android.apps.messaging:incoming_message:2017|10255';
    const first = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: `${conversationKey}|m1`,
          selectedText: 'Confirmed',
          observedAt: '2026-12-22T12:00:00.000Z',
        }),
      ),
    );
    const second = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: `${conversationKey}|m2`,
          selectedText: 'Can we meet?',
          observedAt: '2026-12-22T12:01:00.000Z',
        }),
      ),
    );
    const third = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: `${conversationKey}|m3`,
          selectedText: 'Confirmed',
          observedAt: '2026-12-22T12:02:00.000Z',
        }),
      ),
    );
    expect((await first.json()).duplicate).toBe(false);
    expect((await second.json()).duplicate).toBe(false);
    expect((await third.json()).duplicate).toBe(false);
    expect(
      await db.prisma.communicationEvent.count({
        where: { organizationId: ORG, sourceType: 'google_messages' },
      }),
    ).toBe(3);
    expect(await db.prisma.emailAttention.count()).toBe(3);
    expect(await db.prisma.temporaryCommunicationExcerpt.count()).toBe(3);
  });

  it('keeps retrying the same occurrence id as a duplicate without creating a second event', async () => {
    const body = eligibleBody({
      sourceOccurrenceId: 'mi1_retry_same_occurrence',
      selectedText: 'Please send the lease renewal',
    });
    const first = await createIntake(intakeRequest(body, 'messages-intake-s24-retry-1'));
    const firstJson = await first.json();
    const retry = await createIntake(intakeRequest(body, 'messages-intake-s24-retry-2'));
    expect(firstJson.duplicate).toBe(false);
    const retryJson = await retry.json();
    expect(retryJson.duplicate).toBe(true);
    expect(retryJson.communicationEventId).toBe(firstJson.communicationEventId);
    expect(await db.prisma.communicationEvent.count()).toBe(1);
  });

  it('surfaces a new message as open after the prior conversation item was dismissed', async () => {
    const first = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'mi1_dismissed_first',
          selectedText: 'Tenant in Unit 304 reports a water leak',
        }),
      ),
    );
    const firstId = (await first.json()).communicationEventId as string;
    const dismiss = await decideAttention(
      new Request('http://localhost/api/v1/attention/communications/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ communicationEventId: firstId, decision: 'dismiss' }),
      }),
    );
    expect((await dismiss.json()).state).toBe('dismiss');

    const replay = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'mi1_dismissed_first',
          selectedText: 'Tenant in Unit 304 reports a water leak',
        }),
      ),
    );
    expect((await replay.json()).duplicate).toBe(true);
    const afterReplay = await listAttention(
      new Request('http://localhost/api/v1/attention/communications'),
    );
    expect((await afterReplay.json()).items).toHaveLength(0);

    const next = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'mi1_dismissed_second',
          selectedText: 'The tenant is waiting in the lobby',
          observedAt: '2026-12-22T12:05:00.000Z',
        }),
      ),
    );
    const nextJson = await next.json();
    expect(nextJson.duplicate).toBe(false);
    expect(nextJson.communicationEventId).not.toBe(firstId);

    const listed = await listAttention(
      new Request('http://localhost/api/v1/attention/communications'),
    );
    const page = await listed.json();
    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe(nextJson.communicationEventId);
    expect(page.items[0].state).toBe('open');
    const dismissed = await db.prisma.emailAttention.findFirst({
      where: { communicationEventId: firstId },
    });
    expect(dismissed?.state).toBe('dismiss');
  });

  it('does not persist an excluded OTP when a later eligible occurrence is posted', async () => {
    const otp = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'mi1_otp_stacked',
          selectedText: 'Your verification code is 482910',
        }),
      ),
    );
    expect((await otp.json()).exclusionReason).toBe('otp_or_financial');
    const work = await createIntake(
      intakeRequest(
        eligibleBody({
          sourceOccurrenceId: 'mi1_work_after_otp',
          selectedText: 'Tenant in Unit 304 reports a water leak',
        }),
      ),
    );
    expect((await work.json()).accepted).toBe(true);
    expect(await db.prisma.communicationEvent.count()).toBe(1);
    const excerpt = await db.prisma.temporaryCommunicationExcerpt.findFirst();
    expect(excerpt?.content).toBe('Tenant in Unit 304 reports a water leak');
    expect(excerpt?.content.includes('verification code')).toBe(false);
  });

  it('does not expose a Messages send route', async () => {
    const { existsSync } = await import('node:fs');
    const path = await import('node:path');
    expect(existsSync(path.join(process.cwd(), 'app/api/v1/messages/send/route.ts'))).toBe(false);
  });
});
