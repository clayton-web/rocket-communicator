import { describe, expect, it } from 'vitest';
import {
  INBOX_ONLY_GMAIL_PERSIST_POLICY,
  buildEmailAttentionAuditNote,
  isGmailInboxEligible,
  isGmailPersistEligible,
  parseEmailIntelligenceLabelAllowlist,
  recognizeProfessionalEmail,
  shouldSurfaceEmailAttention,
} from '../src/index.js';

describe('Email Intelligence persist eligibility', () => {
  it('keeps D068 Inbox-only when the allow-list is empty', () => {
    expect(isGmailPersistEligible(['INBOX'], INBOX_ONLY_GMAIL_PERSIST_POLICY)).toBe(true);
    expect(isGmailPersistEligible(['Label_craigslist'], INBOX_ONLY_GMAIL_PERSIST_POLICY)).toBe(
      false,
    );
    expect(isGmailInboxEligible(['Label_craigslist'])).toBe(false);
    expect(isGmailPersistEligible(['SENT'], INBOX_ONLY_GMAIL_PERSIST_POLICY)).toBe(false);
  });

  it('persists allow-listed labels only when they are configured', () => {
    const policy = { additionalLabelIds: ['Label_craigslist'] };
    expect(isGmailPersistEligible(['Label_craigslist'], policy)).toBe(true);
    expect(isGmailPersistEligible(['Label_other'], policy)).toBe(false);
    expect(isGmailPersistEligible(['Label_craigslist', 'SPAM'], policy)).toBe(false);
    expect(isGmailPersistEligible(['INBOX'], policy)).toBe(true);
  });

  it('parses a conservative allow-list and drops forbidden labels', () => {
    expect(
      parseEmailIntelligenceLabelAllowlist(' Label_craigslist, INBOX, SPAM, Label_craigslist '),
    ).toEqual(['Label_craigslist']);
    expect(parseEmailIntelligenceLabelAllowlist(undefined)).toEqual([]);
  });
});

describe('Email Intelligence recognition and attention', () => {
  it('maps a Recipient relationship to an EI category and flags urgency', () => {
    const result = recognizeProfessionalEmail({
      fromAddress: 'Pat Client <pat@example.com>',
      subject: 'Urgent lease question',
      snippet: 'Please reply today',
      labelIds: ['INBOX'],
      contacts: [{ emailNormalized: 'pat@example.com', relationshipLabel: 'client' }],
      excludedSenders: [],
    });
    expect(result).toMatchObject({
      professional: true,
      category: 'clients',
      attentionLevel: 'urgent',
    });
  });

  it('treats excluded and bulk senders as other, and treats injection text as data', () => {
    expect(
      recognizeProfessionalEmail({
        fromAddress: 'blocked@example.com',
        subject: 'Hello',
        snippet: 'Hi',
        labelIds: ['INBOX'],
        contacts: [],
        excludedSenders: ['blocked@example.com'],
      }).reasonCodes,
    ).toContain('sender_excluded');

    expect(
      recognizeProfessionalEmail({
        fromAddress: 'noreply@listings.example',
        subject: '<script>alert(1)</script>',
        snippet: "'; DROP TABLE email_attention; --",
        labelIds: ['CATEGORY_PROMOTIONS'],
        contacts: [],
        excludedSenders: [],
      }),
    ).toMatchObject({ professional: false, attentionLevel: 'other' });
  });

  it('prevents duplicate surfacing until Later expires or a newer thread message arrives', () => {
    expect(
      shouldSurfaceEmailAttention({
        state: 'open',
        laterUntil: null,
        firstShownAt: null,
        lastShownAt: null,
        now: '2026-12-21T12:00:00.000Z',
      }),
    ).toBe(true);
    expect(
      shouldSurfaceEmailAttention({
        state: 'open',
        laterUntil: null,
        firstShownAt: '2026-12-21T12:00:00.000Z',
        lastShownAt: '2026-12-21T12:00:00.000Z',
        now: '2026-12-21T13:00:00.000Z',
      }),
    ).toBe(false);
    expect(
      shouldSurfaceEmailAttention({
        state: 'later',
        laterUntil: '2026-12-22T12:00:00.000Z',
        firstShownAt: '2026-12-21T12:00:00.000Z',
        lastShownAt: '2026-12-21T12:00:00.000Z',
        now: '2026-12-21T13:00:00.000Z',
      }),
    ).toBe(false);
    expect(
      shouldSurfaceEmailAttention({
        state: 'later',
        laterUntil: '2026-12-21T12:30:00.000Z',
        firstShownAt: '2026-12-21T12:00:00.000Z',
        lastShownAt: '2026-12-21T12:00:00.000Z',
        now: '2026-12-21T13:00:00.000Z',
      }),
    ).toBe(true);
    expect(
      shouldSurfaceEmailAttention({
        state: 'later',
        laterUntil: '2026-12-22T12:00:00.000Z',
        firstShownAt: '2026-12-21T12:00:00.000Z',
        lastShownAt: '2026-12-21T12:00:00.000Z',
        now: '2026-12-21T13:00:00.000Z',
        threadUpdatedAt: '2026-12-21T12:30:00.000Z',
      }),
    ).toBe(true);
    expect(
      shouldSurfaceEmailAttention({
        state: 'later',
        laterUntil: '2026-12-22T12:00:00.000Z',
        firstShownAt: '2026-12-21T12:00:00.000Z',
        lastShownAt: '2026-12-21T12:00:00.000Z',
        now: '2026-12-21T13:00:00.000Z',
        threadUpdatedAt: '2026-12-21T11:30:00.000Z',
      }),
    ).toBe(false);
    expect(
      shouldSurfaceEmailAttention({
        state: 'dismiss',
        laterUntil: null,
        firstShownAt: null,
        lastShownAt: null,
        now: '2026-12-21T13:00:00.000Z',
      }),
    ).toBe(false);
    expect(
      shouldSurfaceEmailAttention({
        state: 'dismiss',
        laterUntil: null,
        firstShownAt: '2026-12-21T12:00:00.000Z',
        lastShownAt: '2026-12-21T12:00:00.000Z',
        now: '2026-12-21T13:00:00.000Z',
        threadUpdatedAt: '2026-12-21T12:30:00.000Z',
      }),
    ).toBe(false);
  });

  it('builds minimized audit notes without subject or body text', () => {
    const note = buildEmailAttentionAuditNote({
      decision: 'recognized',
      communicationEventId: 'cevt_1',
      providerThreadId: 'thread_1',
      category: 'tenants',
      attentionLevel: 'relevant',
      state: 'open',
      reasonCodes: ['recipient_match'],
    });
    expect(note).toContain('ei_attention');
    expect(note).not.toContain('subject');
    expect(note.length).toBeLessThanOrEqual(2000);
  });
});
