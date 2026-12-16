import { getDb } from '@/lib/db/server';
import { withCoreRouteLog } from '@/lib/core/http';
import { RELAY_CALLBACK_MAX_BYTES } from '@/lib/core/relay/callback';
import { receiveRelayCallback } from '@/lib/core/turn-service';

/**
 * G1 relay callback receiver (routine -> Rocket) at /api/v1/core/relay-callback. Server to server: no owner session; the
 * shared secret header authorizes. Returns 404 while CORE_G1_RELAY is off.
 */
export async function POST(request: Request) {
  return withCoreRouteLog('core.relay.callback', request, () => receive(request));
}

async function receive(request: Request): Promise<Response> {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > RELAY_CALLBACK_MAX_BYTES) {
    return Response.json({ outcome: 'too_large' }, { status: 413 });
  }
  const raw = await request.text();
  const db = await getDb();
  const result = await receiveRelayCallback(db, {
    raw,
    secretHeader: request.headers.get('x-rocket-relay-secret'),
  });
  return Response.json(result.body, { status: result.status });
}
