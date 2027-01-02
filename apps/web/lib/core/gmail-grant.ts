import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

type TurnIdentity = { requestId: string; organizationId: string; actorId: string };

/** Existing web-only bridge key, with purpose-specific HMAC domains. */
function issueGrant(
  turn: TurnIdentity,
  env: NodeJS.ProcessEnv,
  purpose:
    'conversation-gmail-read-v1' | 'conversation-screenshot-write-v1' | 'conversation-pdf-write-v1',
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
    .update(JSON.stringify([purpose, turn.organizationId, turn.actorId, turn.requestId]))
    .digest('hex');
}

function verifyGrant(
  requestId: string,
  authorization: string | null,
  env: NodeJS.ProcessEnv,
  purpose:
    'conversation-gmail-read-v1' | 'conversation-screenshot-write-v1' | 'conversation-pdf-write-v1',
): TurnIdentity | null {
  if (!/^[A-Za-z0-9_.:~-]{1,64}$/.test(requestId)) return null;
  const supplied = /^Bearer ([0-9a-f]{64})$/.exec(authorization ?? '')?.[1];
  const identity = {
    requestId,
    organizationId: env.OWNER_ORGANIZATION_ID ?? '',
    actorId: env.OWNER_USER_ID ?? '',
  };
  const expected = issueGrant(identity, env, purpose);
  if (
    !supplied ||
    !expected ||
    !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'))
  ) {
    return null;
  }
  return identity;
}

export function issueConversationGmailGrant(turn: TurnIdentity, env = process.env): string | null {
  return issueGrant(turn, env, 'conversation-gmail-read-v1');
}

export function verifyConversationGmailGrant(
  requestId: string,
  authorization: string | null,
  env = process.env,
): TurnIdentity | null {
  return verifyGrant(requestId, authorization, env, 'conversation-gmail-read-v1');
}

/** Not interchangeable with a Gmail grant. Enable only with the existing attachment feature. */
export function issueConversationScreenshotGrant(
  turn: TurnIdentity,
  env = process.env,
): string | null {
  return env.ATTACHMENTS_ENABLED === 'true'
    ? issueGrant(turn, env, 'conversation-screenshot-write-v1')
    : null;
}

export function verifyConversationScreenshotGrant(
  requestId: string,
  authorization: string | null,
  env = process.env,
): TurnIdentity | null {
  return env.ATTACHMENTS_ENABLED === 'true'
    ? verifyGrant(requestId, authorization, env, 'conversation-screenshot-write-v1')
    : null;
}

/** Document transfer is authorized independently of screenshot and Gmail access. */
export function issueConversationPdfGrant(turn: TurnIdentity, env = process.env): string | null {
  return env.ATTACHMENTS_ENABLED === 'true'
    ? issueGrant(turn, env, 'conversation-pdf-write-v1')
    : null;
}

export function verifyConversationPdfGrant(
  requestId: string,
  authorization: string | null,
  env = process.env,
): TurnIdentity | null {
  return env.ATTACHMENTS_ENABLED === 'true'
    ? verifyGrant(requestId, authorization, env, 'conversation-pdf-write-v1')
    : null;
}
