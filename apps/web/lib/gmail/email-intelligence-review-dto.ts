import type {
  CommunicationEvent,
  EmailAttentionCategory,
  EmailAttentionLevel,
  EmailAttentionState,
} from '@aicaa/domain';

export type EmailIntelligenceReviewItemDto = {
  id: string;
  fromAddress: string;
  subject: string | null;
  snippet: string | null;
  receivedAt: string;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  state: EmailAttentionState;
  laterUntil: string | null;
  inboxEligible: boolean;
  hasAttachments: boolean;
  threadMessageCount: number;
};

export type EmailIntelligenceHistoryMessageDto = {
  id: string;
  fromAddress: string;
  subject: string | null;
  snippet: string | null;
  receivedAt: string;
  excerpt: string | null;
  excerptAvailable: boolean;
  hasAttachments: boolean;
};

export type EmailIntelligenceAttachmentListItemDto = {
  attachmentId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
};

export function mapEmailIntelligenceReviewItem(input: {
  event: CommunicationEvent;
  category: EmailAttentionCategory;
  attentionLevel: EmailAttentionLevel;
  state: EmailAttentionState;
  laterUntil: string | null;
  inboxEligible: boolean;
  threadMessageCount: number;
}): EmailIntelligenceReviewItemDto {
  return {
    id: input.event.id,
    fromAddress: input.event.fromAddress,
    subject: input.event.subject,
    snippet: input.event.snippet,
    receivedAt: input.event.receivedAt,
    category: input.category,
    attentionLevel: input.attentionLevel,
    state: input.state,
    laterUntil: input.laterUntil,
    inboxEligible: input.inboxEligible,
    hasAttachments: input.event.hasAttachments,
    threadMessageCount: input.threadMessageCount,
  };
}
