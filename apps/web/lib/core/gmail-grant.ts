import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

type TurnIdentity = { requestId: string; organizationId: string; actorId: string };

/** A separate, web-only key. No OAuth tokens or service-wide bearer on the execution host. */
export function issueConversationGmailGrant(
  turn: TurnIdentity,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const key = env.CORE_GMAIL_BRIDGE_SIGNING_KEY?.trim();
  if (
    !key ||
    !/^[0-9a-f]{64}$/i.test(key) ||
    !env.OWNER_USER_ID ||
    !env.OWNER_ORGANIZATION_ID ||
    turn.actorId !== env.OWNER_USER_ID ||
    turn.organizationId !== env.OWNER_ORGANIZATION_ID
  ) {
    return null;
  }
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(
      JSON.stringify([
        'conversation-gmail-read-v1',
        turn.organizationId,
        turn.actorId,
        turn.requestId,
      ]),
    )
    .digest('hex');
}

export function verifyConversationGmailGrant(
  requestId: string,
  authorization: string | null,
  env: NodeJS.ProcessEnv = process.env,
): TurnIdentity | null {
  if (!/^[A-Za-z0-9_.:~-]{1,64}$/.test(requestId)) return null;
  const supplied = /^Bearer ([0-9a-f]{64})$/.exec(authorization ?? '')?.[1];
  const identity = {
    requestId,
    organizationId: env.OWNER_ORGANIZATION_ID ?? '',
    actorId: env.OWNER_USER_ID ?? '',
  };
  const expected = issueConversationGmailGrant(identity, env);
  if (
    !supplied ||
    !expected ||
    !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'))
  ) {
    return null;
  }
  return identity;
}
