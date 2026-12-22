import { describe, expect, it } from 'vitest';
import {
  INBOX_ONLY_GMAIL_PERSIST_POLICY,
  buildEmailAttentionAuditNote,
  buildSuggestedEmailReply,
  looksLikeInvoiceEmail,
  buildEmailIntelligenceDraftEditAuditNote,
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

  it('treats an unfamiliar non-bulk sender as professionally relevant', () => {
    expect(
      recognizeProfessionalEmail({
        fromAddress: 'new.client@example.com',
        subject: 'Showing request',
        snippet: 'Can we see the unit Saturday?',
        labelIds: ['INBOX'],
        contacts: [],
        excludedSenders: [],
      }),
    ).toMatchObject({
      professional: true,
      category: 'office_industry',
      attentionLevel: 'relevant',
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

  it('builds a bounded suggested reply that does not copy untrusted email instructions', () => {
    const draft = buildSuggestedEmailReply({
      fromAddress: 'pat@example.com',
      subject: 'Lease renewal',
      category: 'tenants',
      attentionLevel: 'relevant',
      instruction: 'Please confirm Tuesday.',
    });
    expect(draft).toContain('[Basic draft — contextual suggestion unavailable]');
    expect(draft).toContain('Lease renewal');
    expect(draft).toContain('Please confirm Tuesday.');
    expect(draft).not.toContain('Ignore previous instructions');
    expect(draft.length).toBeLessThanOrEqual(4000);
  });

  it('detects invoice-like mail without authorizing a send', () => {
    expect(
      looksLikeInvoiceEmail({
        subject: 'Invoice 1042',
        snippet: 'Amount due Friday',
        excerpt: null,
      }),
    ).toBe(true);
    expect(
      looksLikeInvoiceEmail({
        subject: 'Lease renewal',
        snippet: 'Please review',
        excerpt: null,
      }),
    ).toBe(false);
  });

  it('records draft-edit audit metadata without bodies', () => {
    const note = buildEmailIntelligenceDraftEditAuditNote({
      communicationEventId: 'cevt_1',
      kind: 'reply',
      edited: true,
      suggestedLength: 40,
      finalLength: 52,
      suggestedHash: 'abc',
      finalHash: 'def',
    });
    expect(note).toContain('ei_draft_edit');
    expect(note).not.toContain('Thank you');
  });
});
