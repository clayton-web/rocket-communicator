import { isCoreEnabled } from '@/lib/core/flag';
import { jsonErrorResponse } from '@/lib/auth/http';
import { runOwnerGmailRoute } from '@/lib/gmail/route-context';
import {
  decideConversationEmailDraft,
  readConversationEmailDraft,
} from '@/lib/gmail/conversation-email-draft';

export const runtime = 'nodejs';

const ID = /^[A-Za-z0-9_.:~-]{1,64}$/;
const enabled = () => isCoreEnabled() && process.env.CORE_EMAIL_DRAFT_CARD === 'true';
const notFound = () => jsonErrorResponse('NOT_FOUND', 'Email draft was not found.', 404);
const response = (value: unknown) =>
  Response.json(value, { headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: Request) {
  if (!enabled()) return notFound();
  return runOwnerGmailRoute(request, async (ctx) => {
    const requestId = new URL(request.url).searchParams.get('requestId');
    if (!requestId || !ID.test(requestId)) return notFound();
    return response(await readConversationEmailDraft(ctx, requestId));
  });
}

export async function POST(request: Request) {
  if (!enabled()) return notFound();
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return jsonErrorResponse('VALIDATION_ERROR', 'JSON is required.', 400);
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) {
    return jsonErrorResponse('FORBIDDEN', 'Cross-origin action refused.', 403);
  }
  return runOwnerGmailRoute(request, async (ctx) => {
    const raw = await request.text();
    if (raw.length > 16000) return jsonErrorResponse('VALIDATION_ERROR', 'Draft is too long.', 400);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonErrorResponse('VALIDATION_ERROR', 'Invalid JSON.', 400);
    }
    if (
      !body ||
      typeof body.requestId !== 'string' ||
      !ID.test(body.requestId) ||
      !['send', 'discard'].includes(body.action) ||
      typeof body.from !== 'string'
    ) {
      return jsonErrorResponse('VALIDATION_ERROR', 'Invalid draft decision.', 400);
    }
    return response(await decideConversationEmailDraft(ctx, body.requestId, body));
  });
}
