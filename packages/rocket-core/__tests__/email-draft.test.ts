import { describe, expect, it } from 'vitest';
import {
  conversationEmailEditMetrics,
  conversationEmailDraftHistory,
  decodeConversationEmailDraft,
  encodeConversationEmailDraft,
} from '../src/email-draft.js';

const draft = {
  to: ['owner@example.com'],
  cc: [],
  bcc: [],
  subject: 'Follow-up',
  body: 'Hello, please send the documents. Thank you.',
  replyToMessageId: null,
};

describe('conversation email draft', () => {
  it('round-trips structured data without changing the reviewed body', () => {
    expect(decodeConversationEmailDraft(encodeConversationEmailDraft(draft))).toEqual(draft);
  });
  it('allows unresolved recipients but rejects header injection and oversized notes', () => {
    expect(encodeConversationEmailDraft({ ...draft, to: [] })).not.toBeNull();
    expect(
      encodeConversationEmailDraft({ ...draft, subject: 'x\r\nBcc: other@example.com' }),
    ).toBeNull();
    expect(encodeConversationEmailDraft({ ...draft, body: '"'.repeat(5000) })).toBeNull();
    expect(
      encodeConversationEmailDraft({ ...draft, to: ['a@example.com\nBcc: b@example.com'] }),
    ).toBeNull();
    expect(decodeConversationEmailDraft('ROCKET_EMAIL_DRAFT_V1\n{')).toBeNull();
  });
  it('shows the actual prior draft and reply source, not storage markers or promises', () => {
    const reply = { ...draft, replyToMessageId: 'source-message' };
    const history = conversationEmailDraftHistory(reply, 'ambiguous');
    expect(history).toContain('delivery unconfirmed — do not resend');
    expect(history).toContain('Reply Gmail message ID: source-message');
    expect(history).toContain(reply.body);
    expect(history).not.toContain('ROCKET_EMAIL_DRAFT_V1');
    expect(conversationEmailDraftHistory(reply, 'accepted')).toContain('accepted by Gmail');
    expect(conversationEmailDraftHistory(reply, 'discarded')).toContain('discarded');
  });
  it('retains an explicitly empty attachment list and a verified empty manifest', () => {
    const parsed = decodeConversationEmailDraft(
      encodeConversationEmailDraft({
        ...draft,
        attachments: [],
        manifest: [],
      }),
    );
    expect(parsed?.attachments).toEqual([]);
    expect(parsed?.manifest).toEqual([]);
  });

  it('carries stored PDF IDs in revision history without embedding the file', () => {
    const id = 'att_' + 'e'.repeat(32);
    const decoded = decodeConversationEmailDraft(
      encodeConversationEmailDraft({
        ...draft,
        attachments: [{ key: 'pdf', source: 'core', attachmentId: id, filename: 'Report.pdf' }],
      }),
    );
    expect(decoded?.attachments?.[0]?.attachmentId).toBe(id);
    expect(conversationEmailDraftHistory(decoded!)).toContain(id);
  });

  it('keeps durable edit metrics free of email addresses and correspondence text', () => {
    const metrics = conversationEmailEditMetrics(draft, {
      ...draft,
      to: ['different@example.com'],
      body: 'Shorter.',
    });
    expect(metrics.changedFields).toEqual(['to', 'body']);
    expect(JSON.stringify(metrics)).not.toContain('@');
    expect(JSON.stringify(metrics)).not.toContain('Shorter.');
  });
  it('preserves Gmail draft ids and attachment requests in the same envelope', () => {
    const withFiles = {
      ...draft,
      replyToMessageId: '1a2c9ddbabc5b26b',
      gmailDraftId: 'r-draft-1',
      gmailMessageId: '1a2cffffabc5b26b',
      attachments: [
        {
          key: 'pds',
          source: 'gmail',
          sourceMessageId: '1a21f9e3bf5fabc0',
          filename: '2.2 PDS_signed.pdf',
        },
        {
          key: 'paragon',
          source: 'paragon_pdf',
          filename: 'Paragon MLS Full Realtor PDF',
        },
      ],
      manifest: [
        {
          key: 'pds',
          filename: '2.2 PDS_signed.pdf',
          sizeBytes: 795590,
          status: 'attached' as const,
        },
        {
          key: 'paragon',
          filename: 'Paragon MLS Full Realtor PDF',
          sizeBytes: null,
          status: 'not_retrievable' as const,
          reason: 'Not attached (not retrievable yet)',
        },
      ],
    };
    const decoded = decodeConversationEmailDraft(encodeConversationEmailDraft(withFiles));
    expect(decoded).toEqual(withFiles);
    const history = conversationEmailDraftHistory(decoded!, undefined);
    expect(history).toContain('Gmail draft ID: r-draft-1');
    expect(history).toContain('2.2 PDS_signed.pdf');
    expect(history).toContain('Not attached (not retrievable yet)');
    expect(history).toContain('Never claim an attachment is attached');
  });
});
