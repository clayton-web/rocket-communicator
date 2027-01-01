import { getDb } from '@/lib/db/server';
import { isCoreEnabled } from '@/lib/core/flag';
import { verifyConversationScreenshotGrant } from '@/lib/core/gmail-grant';
import { isActiveConversationTurn } from '@/lib/core/active-conversation-turn';
import { attachmentsGate } from '@/lib/core/attachments/http';
import { ATTACHMENTS_PER_TURN_MAX, detectContentType } from '@/lib/core/attachments/limits';
import { createAttachment } from '@/lib/core/attachments/service';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Match ConversationBrowser.screenshot's existing viewport limit.
const MAX_BYTES = 1_500_000;
const PRODUCER = 'browser-screenshot';

function reply(status: number) {
  return Response.json(
    { ok: status === 201 },
    {
      status,
      headers: { 'Cache-Control': 'private, no-store' },
    },
  );
}

/** Only a live owner turn's purpose-specific grant may attach its browser JPEG. */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!isCoreEnabled()) return reply(403);
    const requestId = new URL(request.url).searchParams.get('requestId') ?? '';
    const identity = verifyConversationScreenshotGrant(
      requestId,
      request.headers.get('authorization'),
    );
    if (!identity) return reply(401);
    const storage = attachmentsGate();
    if (storage instanceof Response) return reply(storage.status);
    if (request.headers.get('content-type') !== 'image/jpeg' || !request.body) return reply(400);
    if (Number(request.headers.get('content-length') ?? '0') > MAX_BYTES) return reply(413);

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
        if (size > MAX_BYTES) {
          await reader.cancel().catch(() => undefined);
          return reply(413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks, size);
    if (detectContentType(bytes) !== 'image/jpeg') return reply(415);

    const { organizationId, actorId } = identity;
    const count = await db.coreAttachment.count({
      where: { organizationId, actorId, requestId, origin: 'assistant_result', producer: PRODUCER },
    });
    if (count >= ATTACHMENTS_PER_TURN_MAX) return reply(429);
    if (!(await isActiveConversationTurn(db, identity, request.signal))) return reply(403);

    await createAttachment(db, storage, identity, {
      bytes,
      origin: 'assistant_result',
      requestId,
      producer: PRODUCER,
      fileName: 'browser-screenshot.jpg',
    });
    return reply(201);
  } catch {
    // Never log the grant, bytes, URL, page title or raw storage errors.
    return reply(503);
  }
}
