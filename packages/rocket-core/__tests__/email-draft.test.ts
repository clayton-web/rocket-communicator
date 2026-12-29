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
});
