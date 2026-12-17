import type { InstructionFolder } from '../g1/policy';

/**
 * G1 day one: Grok Bots are replaceable execution resources that the owner configures by hand.
 * The registry is plain server config. It holds no secrets: each entry names the environment
 * variables that hold the bot's webhook URL and key. No bot is created or managed by Rocket.
 *
 * ROCKET_RELAY_BOTS='[{"id":"research","label":"Rocket Research","folders":["rental-services"],
 *   "urlEnv":"ROCKET_RELAY_RESEARCH_URL","keyEnv":"ROCKET_RELAY_RESEARCH_KEY"}]'
 */
export interface RelayBotConfig {
  readonly id: string;
  readonly label: string;
  readonly folders: readonly InstructionFolder[];
  readonly urlEnv: string;
  readonly keyEnv: string;
}

const ID = /^[a-z][a-z0-9-]{0,31}$/;
const ENV = /^ROCKET_RELAY_[A-Z0-9_]{1,48}$/;
const FOLDERS = new Set<InstructionFolder>(['rental-services', 'documents', 'administration']);

/** Parse the registry. Invalid entries are dropped, never guessed. */
export function parseRelayBots(raw: string | undefined): RelayBotConfig[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: RelayBotConfig[] = [];
  const seen = new Set<string>();
  for (const item of parsed.slice(0, 10)) {
    if (typeof item !== 'object' || item === null) continue;
    const e = item as Record<string, unknown>;
    if (typeof e.id !== 'string' || !ID.test(e.id) || seen.has(e.id)) continue;
    if (typeof e.label !== 'string' || e.label.length === 0 || e.label.length > 60) continue;
    if (typeof e.urlEnv !== 'string' || !ENV.test(e.urlEnv)) continue;
    if (typeof e.keyEnv !== 'string' || !ENV.test(e.keyEnv)) continue;
    const folders = Array.isArray(e.folders)
      ? (e.folders.filter((f) => FOLDERS.has(f as InstructionFolder)) as InstructionFolder[])
      : [];
    seen.add(e.id);
    out.push({ id: e.id, label: e.label, folders, urlEnv: e.urlEnv, keyEnv: e.keyEnv });
  }
  return out;
}

export type BotChoice =
  | { readonly kind: 'bot'; readonly bot: RelayBotConfig; readonly reason: 'owner' | 'folder' }
  | { readonly kind: 'core'; readonly reason: 'no_bot_for_folder' | 'no_folder' }
  | { readonly kind: 'ask_owner'; readonly reason: 'unknown_bot' };

/**
 * Simple choice, no routing engine: the bot the owner named, else the first configured bot for
 * the first selected folder, else Rocket answers itself (worker ask).
 */
export function chooseBot(
  bots: readonly RelayBotConfig[],
  folders: readonly InstructionFolder[],
  ownerChoice?: string | null,
): BotChoice {
  if (ownerChoice) {
    const bot = bots.find((b) => b.id === ownerChoice);
    return bot
      ? { kind: 'bot', bot, reason: 'owner' }
      : { kind: 'ask_owner', reason: 'unknown_bot' };
  }
  if (folders.length === 0) return { kind: 'core', reason: 'no_folder' };
  for (const folder of folders) {
    const bot = bots.find((b) => b.folders.includes(folder));
    if (bot) return { kind: 'bot', bot, reason: 'folder' };
  }
  return { kind: 'core', reason: 'no_bot_for_folder' };
}
