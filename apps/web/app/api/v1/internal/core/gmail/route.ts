import { randomUUID } from 'node:crypto';
import { asOrganizationId, asOwnerId, ownerActor } from '@aicaa/domain';
import { verifyConversationGmailGrant } from '@/lib/core/gmail-grant';
import { STEP6_CONVERSATION_CAPABILITY } from '@/lib/core/step6-queue';
import { getDb } from '@/lib/db/server';
import { loadOwnerGmailAccessToken } from '@/lib/gmail/email-intelligence-review-service';
import { getMessage, listMessages } from '@/lib/gmail/gmail-api-client';
import { normalizeGmailMessage } from '@/lib/gmail/normalize';

export const runtime = 'nodejs';
export const maxDuration = 60;

function reply(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

const MAX_TURN_AGE_MS = 15 * 60_000;

function preview(message: ReturnType<typeof normalizeGmailMessage>) {
  return {
    id: message.providerMessageId,
    date: message.internalDate,
    from: message.fromAddress.slice(0, 200),
    to: message.toAddresses.slice(0, 3).map((address) => address.slice(0, 200)),
    subject: message.subject?.slice(0, 250) ?? null,
    snippet: message.snippet?.slice(0, 350) ?? null,
  };
}

/** Only a web-issued grant on a live, owner-authenticated ask can read the connected mailbox. */
export async function POST(request: Request): Promise<Response> {
  try {
    const text = await request.text();
    if (text.length > 4_096) return reply({ error: 'Invalid Gmail tool request.' }, 400);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return reply({ error: 'Invalid Gmail tool request.' }, 400);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return reply({ error: 'Invalid Gmail tool request.' }, 400);
    }
    const body = parsed as Record<string, unknown>;
    if (typeof body.requestId !== 'string') {
      return reply({ error: 'Invalid Gmail tool request.' }, 400);
    }
    const identity = verifyConversationGmailGrant(
      body.requestId,
      request.headers.get('authorization'),
    );
    if (!identity) return reply({ error: 'Gmail access is not authorized.' }, 401);
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const pageToken = typeof body.pageToken === 'string' ? body.pageToken : undefined;
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    const search =
      body.operation === 'search' &&
      query.length > 0 &&
      query.length <= 1_000 &&
      (body.pageToken === undefined || (pageToken !== undefined && pageToken.length <= 2_048));
    const read = body.operation === 'read' && /^[A-Za-z0-9_-]{1,128}$/.test(messageId);
    if (!search && !read) return reply({ error: 'Invalid Gmail tool request.' }, 400);

    const { organizationId, actorId, requestId } = identity;
    const db = await getDb();
    // Step 6 executes while leased, unlike the scenario launcher which marks running.
    // Check the actual owner request as well as lease, age, cancellation and org-stop.
    const active = async () => {
      const now = new Date();
      const [turn, lease, cancel, stop] = await Promise.all([
        db.coreRequest.findFirst({
          where: {
            id: requestId,
            organizationId,
            actorId,
            source: 'owner',
            workflowId: STEP6_CONVERSATION_CAPABILITY,
            status: 'running',
            createdAt: { gt: new Date(now.getTime() - MAX_TURN_AGE_MS) },
          },
          select: { id: true },
        }),
        db.executionTaskQueue.findFirst({
          where: {
            id: 'q6_' + requestId,
            taskId: requestId,
            organizationId,
            capabilityId: STEP6_CONVERSATION_CAPABILITY,
            control: null,
            status: { in: ['leased', 'running'] },
            leaseOwner: { not: null },
            leaseExpiresAt: { gt: now },
          },
          select: { id: true },
        }),
        db.executionTaskQueue.findFirst({
          where: {
            organizationId,
            taskId: requestId,
            control: 'cancel',
            status: { in: ['queued', 'leased', 'running'] },
          },
          select: { id: true },
        }),
        db.executionOrgStop.findUnique({
          where: { organizationId },
          select: { organizationId: true },
        }),
      ]);
      return Boolean(turn && lease && !cancel && !stop && !request.signal.aborted);
    };
    if (!(await active())) {
      return reply({ error: 'Gmail access is no longer authorized for this turn.' }, 403);
    }

    const { accessToken } = await loadOwnerGmailAccessToken({
      owner: ownerActor(asOwnerId(actorId), asOrganizationId(organizationId)),
      db,
      now: new Date().toISOString(),
      requestId: randomUUID(),
    });
    if (!(await active())) {
      return reply({ error: 'Gmail access is no longer authorized for this turn.' }, 403);
    }
    let result: unknown;
    if (search) {
      const page = await listMessages({
        accessToken,
        labelIds: [],
        q: query,
        pageToken,
        maxResults: 5,
      });
      const refs = page.messages.slice(0, 5);
      // Short previews let the model choose relevant messages without multiple model round trips.
      const previews = await Promise.allSettled(
        refs.map(async ({ id }) =>
          preview(
            normalizeGmailMessage(
              await getMessage({ accessToken, messageId: id, metadataOnly: true }),
            ),
          ),
        ),
      );
      result = {
        messages: previews.map((item, index) =>
          item.status === 'fulfilled' ? item.value : { id: refs[index]!.id },
        ),
        nextPageToken: page.nextPageToken ?? null,
      };
    } else {
      const message = normalizeGmailMessage(await getMessage({ accessToken, messageId }));
      result = { ...preview(message), text: message.excerptContent };
    }
    if (!(await active())) {
      return reply({ error: 'Gmail access is no longer authorized for this turn.' }, 403);
    }
    return reply(result);
  } catch {
    // Never log/return query, mail, raw provider errors, grants or OAuth credentials.
    return reply({ error: 'Gmail is unavailable. Check the connected mailbox in settings.' }, 503);
  }
}
