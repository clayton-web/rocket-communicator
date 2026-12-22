import 'server-only';
import type { GmailMessage, GmailMessagePart } from '../gmail-api-client';
import type { OutboundAddress, OutboundMimeMessage } from '../transport/outbound-types';
import { transportFailure, type TransportFailure } from '../transport/errors';
import type { GmailTransportDeliveryPath } from '../transport/gmail-transport';

/**
 * Native threaded reply builder for Email Intelligence.
 *
 * Ports the pure reply-header helpers from the Master PM Portal (`buildThreadReplyDraftMime`)
 * as copied code only: Re: subject, In-Reply-To, References. This module does not create Gmail
 * drafts, does not request gmail.compose, and does not send. Callers pass the result to the
 * existing gmail.send transport with the source threadId.
 */

export type GmailReplyMessage = OutboundMimeMessage & { deliveryPath: GmailTransportDeliveryPath };

export interface GmailReplyInput {
  from: OutboundAddress;
  to: OutboundAddress;
  textBody: string;
  source: GmailMessage;
}

export type GmailReplyBuildResult =
  | {
      ok: true;
      message: GmailReplyMessage;
      threadId: string;
      inReplyTo: string;
      references: string;
    }
  | { ok: false; failure: TransportFailure };

function headerValue(part: GmailMessagePart | undefined, name: string): string | undefined {
  const target = name.toLowerCase();
  for (const header of part?.headers ?? []) {
    if ((header.name ?? '').toLowerCase() === target) {
      return header.value ?? undefined;
    }
  }
  return undefined;
}

/** Ported: wrap a Message-ID in angle brackets; reject empty or multiline values. */
export function bracketMessageId(raw: string): string | null {
  const inner = raw.replace(/^<|>$/g, '').trim();
  if (!inner || inner.includes('\n') || inner.includes('\r') || /\s/.test(inner)) {
    return null;
  }
  return `<${inner}>`;
}

/** Ported: single Re: prefix, collapsing repeated Re: chains. */
export function replySubjectLine(original: string | null | undefined): string {
  const base = original?.trim() || '(no subject)';
  const noReChains = base.replace(/^(Re:\s*)+/gi, '').trim() || '(no subject)';
  return `Re: ${noReChains}`;
}

function collectReferenceIds(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  const ids: string[] = [];
  const matches = raw.match(/<[^<>\s]+>/g) ?? [];
  for (const match of matches) {
    const bracketed = bracketMessageId(match);
    if (bracketed && !ids.includes(bracketed)) {
      ids.push(bracketed);
    }
  }
  return ids;
}

export function buildReplyReferences(input: {
  messageId: string;
  existingReferences?: string;
}): string {
  const ids = collectReferenceIds(input.existingReferences);
  if (!ids.includes(input.messageId)) {
    ids.push(input.messageId);
  }
  return ids.join(' ');
}

/**
 * Build a threaded reply MIME model from the exact source Gmail message.
 * Fails closed when Message-ID or threadId is missing.
 */
export function buildGmailReply(input: GmailReplyInput): GmailReplyBuildResult {
  const threadId = input.source.threadId?.trim() ?? '';
  if (!threadId) {
    return {
      ok: false,
      failure: transportFailure('GMAIL_SOURCE_MESSAGE_UNAVAILABLE', 'missing_thread'),
    };
  }
  const messageIdRaw = headerValue(input.source.payload, 'Message-ID');
  const inReplyTo = messageIdRaw ? bracketMessageId(messageIdRaw) : null;
  if (!inReplyTo) {
    return {
      ok: false,
      failure: transportFailure('GMAIL_SOURCE_MESSAGE_UNAVAILABLE', 'missing_message_id'),
    };
  }
  const references = buildReplyReferences({
    messageId: inReplyTo,
    existingReferences: headerValue(input.source.payload, 'References'),
  });
  const textBody = input.textBody.trim();
  if (!textBody) {
    return { ok: false, failure: transportFailure('GMAIL_INVALID_MESSAGE', 'empty_body') };
  }
  return {
    ok: true,
    threadId,
    inReplyTo,
    references,
    message: {
      from: input.from,
      to: input.to,
      subject: replySubjectLine(headerValue(input.source.payload, 'Subject')),
      textBody,
      inReplyTo,
      references,
      deliveryPath: 'gmail_reply',
    },
  };
}
