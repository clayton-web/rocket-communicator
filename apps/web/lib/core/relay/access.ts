import { parseRelayBots, type RelayBotConfig } from './bots';
import type { RelayEndpoint } from './client';

/**
 * Server-only access to relay credentials (Director ruling, Dec 15, 8:25 PM PT).
 *
 * The relay flag and every relay secret are read here, from the server process
 * environment only. Nothing named NEXT_PUBLIC_* is accepted, so a browser bundle
 * can never carry a relay key. Values are returned only to the server-side submit
 * call and are never put in the job payload, audit notes, logs or responses.
 * Not wired to any route yet.
 */

export type RelayAccessMode = 'synthetic' | 'production';
export type RelayEnv = Readonly<Record<string, string | undefined>>;

/** Flag for the bot path. Off unless the server sets CORE_G1_RELAY=true. */
export function isRelayEnabled(env: RelayEnv = process.env): boolean {
  return env.CORE_G1_RELAY === 'true';
}

/**
 * Ordinary chat uses Conversation v2 when that flag is on. Keyword relay interception
 * stays available as a rollback: set CORE_G1_RELAY_CHAT=true (with CORE_G1_RELAY=true).
 * When Conversation v2 is off, relay behaviour is unchanged.
 */
export function isRelayChatEnabled(env: RelayEnv = process.env): boolean {
  if (!isRelayEnabled(env)) return false;
  if (env.CORE_CONVERSATION_V2 === 'true' && env.CORE_G1_RELAY_CHAT !== 'true') return false;
  return true;
}

/** Which relay access this deployment holds. Anything other than 'production' is 'synthetic'. */
export function relayMode(env: RelayEnv = process.env): RelayAccessMode {
  return env.CORE_G1_RELAY_MODE === 'production' ? 'production' : 'synthetic';
}

export type EndpointResult =
  | { readonly ok: true; readonly endpoint: RelayEndpoint }
  | {
      readonly ok: false;
      readonly reason:
        'relay_disabled' | 'client_exposed_name' | 'not_configured' | 'mode_mismatch';
    };

const MIN_KEY_LENGTH = 16;

function httpsOnly(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Resolve one bot's webhook endpoint. The registry names environment variables; the values
 * never appear in configuration that clients can read. A secret variable whose name ends in
 * _TEST marks test access: production mode refuses it, and synthetic mode refuses a variable
 * without that suffix. That keeps test and production access apart by name.
 */
export function resolveRelayEndpoint(
  bot: RelayBotConfig,
  env: RelayEnv = process.env,
): EndpointResult {
  if (!isRelayEnabled(env)) return { ok: false, reason: 'relay_disabled' };
  if (bot.keyEnv.startsWith('NEXT_PUBLIC_') || bot.urlEnv.startsWith('NEXT_PUBLIC_')) {
    return { ok: false, reason: 'client_exposed_name' };
  }
  const isTest = bot.keyEnv.endsWith('_TEST');
  if (relayMode(env) === 'production' ? isTest : !isTest) {
    return { ok: false, reason: 'mode_mismatch' };
  }
  const webhookUrl = env[bot.urlEnv];
  const bearerKey = env[bot.keyEnv];
  if (!webhookUrl || !httpsOnly(webhookUrl) || !bearerKey || bearerKey.length < MIN_KEY_LENGTH) {
    return { ok: false, reason: 'not_configured' };
  }
  return { ok: true, endpoint: { webhookUrl, bearerKey } };
}

/** Bots configured on this server (env names only). */
export function configuredRelayBots(env: RelayEnv = process.env): RelayBotConfig[] {
  return parseRelayBots(env.ROCKET_RELAY_BOTS);
}

/** Remove every configured relay secret and webhook URL from text that may be logged or stored. */
export function redactRelaySecrets(text: string, env: RelayEnv = process.env): string {
  let out = text;
  for (const bot of configuredRelayBots(env)) {
    for (const name of [bot.keyEnv, bot.urlEnv]) {
      const value = env[name];
      if (value && value.length >= 8) out = out.split(value).join('[relay-redacted]');
    }
  }
  const callback = env.ROCKET_RELAY_CALLBACK_SECRET;
  if (callback && callback.length >= 8) out = out.split(callback).join('[relay-redacted]');
  return out;
}

/** True when the text contains no configured relay secret or webhook URL. */
export function containsNoRelaySecret(text: string, env: RelayEnv = process.env): boolean {
  return redactRelaySecrets(text, env) === text;
}
