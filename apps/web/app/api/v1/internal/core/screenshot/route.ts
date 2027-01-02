import { getDb } from '@/lib/db/server';
import { isCoreEnabled } from '@/lib/core/flag';
import {
  verifyConversationScreenshotGrant,
  verifyConversationPdfGrant,
} from '@/lib/core/gmail-grant';
import { isActiveConversationTurn } from '@/lib/core/active-conversation-turn';
import { attachmentsGate } from '@/lib/core/attachments/http';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_TURN_MAX,
  detectContentType,
} from '@/lib/core/attachments/limits';
import { createAttachment } from '@/lib/core/attachments/service';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Match ConversationBrowser.screenshot's existing viewport limit.
const MAX_BYTES = 1_500_000;

function reply(status: number, attachmentId?: string) {
  return Response.json(
    { ok: status === 201, ...(attachmentId ? { attachmentId } : {}) },
    {
      status,
      headers: { 'Cache-Control': 'private, no-store' },
    },
  );
}

/** Only a live owner turn's purpose-specific grant may attach its authorized browser capture. */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!isCoreEnabled()) return reply(403);
    const params = new URL(request.url).searchParams;
    const requestId = params.get('requestId') ?? '';
    const kind = params.get('kind') ?? 'screenshot';
    if (kind !== 'screenshot' && kind !== 'pdf') return reply(400);
    const pdf = kind === 'pdf';
    const mediaType = pdf ? 'application/pdf' : 'image/jpeg';
    const maxBytes = pdf ? ATTACHMENT_MAX_BYTES : MAX_BYTES;
    const producer = pdf ? 'browser-pdf' : 'browser-screenshot';
    const verify = pdf ? verifyConversationPdfGrant : verifyConversationScreenshotGrant;
    const identity = verify(requestId, request.headers.get('authorization'));
    if (!identity) return reply(401);
    let fileName = 'browser-screenshot.jpg';
    if (pdf) {
      try {
        fileName = decodeURIComponent(
          request.headers.get('x-rocket-file-name') ?? 'paragon-report.pdf',
        );
        if (fileName.length > 200 || !/\.pdf$/i.test(fileName) || /[\x00-\x1f\x7f]/.test(fileName))
          return reply(400);
      } catch {
        return reply(400);
      }
    }
    const storage = attachmentsGate();
    if (storage instanceof Response) return reply(storage.status);
    if (request.headers.get('content-type') !== mediaType || !request.body) return reply(400);
    if (Number(request.headers.get('content-length') ?? '0') > maxBytes) return reply(413);

    const db = await getDb();
    if (!(await isActiveConversationTurn(db, identity, request.signal))) return reply(403);

    // Bound actual bytes even if the sender omits Content-Length.
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return reply(413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks, size);
    if (detectContentType(bytes) !== mediaType) return reply(415);

    const { organizationId, actorId } = identity;
    const count = await db.coreAttachment.count({
      where: {
        organizationId,
        actorId,
        requestId,
        origin: 'assistant_result',
        producer: { in: ['browser-screenshot', 'browser-pdf'] },
      },
    });
    if (count >= ATTACHMENTS_PER_TURN_MAX) return reply(429);
    if (!(await isActiveConversationTurn(db, identity, request.signal))) return reply(403);

    const attachment = await createAttachment(db, storage, identity, {
      bytes,
      origin: 'assistant_result',
      requestId,
      producer,
      fileName,
    });
    return reply(201, pdf ? attachment.attachmentId : undefined);
  } catch {
    // Never log the grant, bytes, URL, page title or raw storage errors.
    return reply(503);
  }
}
