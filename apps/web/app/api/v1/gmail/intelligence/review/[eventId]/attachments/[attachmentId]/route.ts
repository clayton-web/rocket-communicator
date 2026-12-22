import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { streamOwnerEmailIntelligenceAttachment } from '@/lib/gmail/email-intelligence-review-service';
import {
  attachmentDisposition,
  resolveAttachmentContentType,
} from '@/lib/gmail/email-intelligence-attachments';
import {
  emailIntelligenceUnavailableResponse,
  isEmailIntelligenceEnabled,
} from '@/lib/gmail/email-intelligence-config';

export const runtime = 'nodejs';

/**
 * GET /api/v1/gmail/intelligence/review/{eventId}/attachments/{attachmentId}
 *
 * Owner-authenticated read-only stream. Bytes are not stored. Access is bound to the
 * authenticated organization and Gmail account.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string; attachmentId: string }> },
) {
  if (!isEmailIntelligenceEnabled()) {
    return emailIntelligenceUnavailableResponse();
  }
  const { eventId, attachmentId } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    const streamed = await streamOwnerEmailIntelligenceAttachment(
      {
        owner: ctx.owner,
        db: ctx.db,
        now: ctx.now,
        requestId: ctx.requestId,
      },
      eventId,
      decodeURIComponent(attachmentId),
    );
    const resolved = resolveAttachmentContentType(streamed.mimeType);
    return new Response(new Uint8Array(streamed.bytes), {
      status: 200,
      headers: {
        'Content-Type': resolved.contentType,
        'Content-Length': String(streamed.bytes.length),
        'Content-Disposition': attachmentDisposition(streamed.filename, resolved.inline),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'",
      },
    });
  });
}
