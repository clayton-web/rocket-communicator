// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  bracketMessageId,
  buildGmailReply,
  buildReplyReferences,
  replySubjectLine,
} from '@/lib/gmail/outbound/gmail-reply';
import { buildMimeMessage } from '@/lib/gmail/transport/mime';
import type { GmailMessage } from '@/lib/gmail/gmail-api-client';

function source(overrides: Partial<GmailMessage> = {}): GmailMessage {
  return {
    id: 'msg_1',
    threadId: 'thread_src',
    payload: {
      headers: [
        { name: 'Message-ID', value: '<src@example.com>' },
        { name: 'References', value: '<prev@example.com>' },
        { name: 'Subject', value: 'Re: Lease renewal' },
      ],
    },
    ...overrides,
  };
}

describe('EI native threaded reply builder', () => {
  it('ports Re:, In-Reply-To, and References without creating a Gmail draft', () => {
    expect(replySubjectLine('Re: Re: Lease renewal')).toBe('Re: Lease renewal');
    expect(bracketMessageId('src@example.com')).toBe('<src@example.com>');
    expect(
      buildReplyReferences({
        messageId: '<src@example.com>',
        existingReferences: '<prev@example.com>',
      }),
    ).toBe('<prev@example.com> <src@example.com>');

    const built = buildGmailReply({
      from: { email: 'owner@example.com' },
      to: { email: 'pat@example.com' },
      textBody: 'Thanks, I will follow up.',
      source: source(),
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.threadId).toBe('thread_src');
    expect(built.message.subject).toBe('Re: Lease renewal');
    const raw = buildMimeMessage(built.message);
    expect(raw).toContain('In-Reply-To: <src@example.com>');
    expect(raw).toContain('References: <prev@example.com> <src@example.com>');
    expect(raw).toContain('Subject: Re: Lease renewal');
  });

  it('fails closed when Message-ID or threadId is missing', () => {
    const missingId = buildGmailReply({
      from: { email: 'owner@example.com' },
      to: { email: 'pat@example.com' },
      textBody: 'Hello',
      source: source({ payload: { headers: [{ name: 'Subject', value: 'Hi' }] } }),
    });
    expect(missingId.ok).toBe(false);
    const missingThread = buildGmailReply({
      from: { email: 'owner@example.com' },
      to: { email: 'pat@example.com' },
      textBody: 'Hello',
      source: source({ threadId: undefined }),
    });
    expect(missingThread.ok).toBe(false);
  });
});
