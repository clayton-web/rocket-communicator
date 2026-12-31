import { isCoreEnabled } from '@/lib/core/flag';
import { jsonErrorResponse } from '@/lib/auth/http';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import { streamConversationGmailDraftAttachment } from '@/lib/gmail/conversation-gmail-draft-save';
import {
  attachmentDisposition,
  resolveAttachmentContentType,
} from '@/lib/gmail/email-intelligence-attachments';

export const runtime = 'nodejs';

const ID = /^[A-Za-z0-9_.:~-]{1,64}$/;
const KEY = /^[A-Za-z0-9_.:-]{1,64}$/;
const enabled = () => isCoreEnabled() && process.env.CORE_EMAIL_DRAFT_CARD === 'true';
const notFound = () => jsonErrorResponse('NOT_FOUND', 'Draft attachment was not found.', 404);

export async function GET(
  request: Request,
  context: { params: Promise<{ attachmentKey: string }> },
) {
  if (!enabled()) return notFound();
  const { attachmentKey } = await context.params;
  return runOwnerGmailRoute(request, async (ctx) => {
    const requestId = new URL(request.url).searchParams.get('requestId');
    if (!requestId || !ID.test(requestId) || !KEY.test(attachmentKey)) return notFound();
    const streamed = await streamConversationGmailDraftAttachment(ctx, requestId, attachmentKey);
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
