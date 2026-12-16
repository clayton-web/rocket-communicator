import type { ContextTurn } from './ask';

/**
 * Conversation v2 for ask turns (Director ruling, Dec 16 2026), web side.
 *
 * Off unless CORE_CONVERSATION_V2 is exactly "true" in the web environment. When on, the
 * ask flow still queues the legacy Step 6 prompt unchanged (the worker falls back to it
 * when its own flag is off) and adds a v2 payload in the same queue row: the owner's
 * message, relevant earlier turns of the same thread as real chat messages, and an
 * injection point for owner-confirmed instructions (instruction folders, preferences).
 *
 * "Relevant" here is the thread itself: the most recent retained turns of the same
 * conversation, newest kept first, within a token budget. Nothing outside the thread is
 * loaded. Text is never clipped per turn; a turn that does not fit is left out whole.
 */

export const CORE_CONVERSATION_V2_FLAG = 'CORE_CONVERSATION_V2';
export const CONVERSATION_V2_VERSION = 2;
/** Earlier turns considered for history (each is up to one user and one assistant message). */
export const CONVERSATION_V2_CONTEXT_TURNS = 16;
/** Ancestors visited when assembling v2 context. */
export const CONVERSATION_V2_ANCESTOR_WALK = 24;
/** History budget in estimated tokens (about 40,000 characters of English). */
export const CONVERSATION_V2_HISTORY_TOKEN_BUDGET = 10_000;
/** Must stay under the worker's CONVERSATION_PAYLOAD_CHARS_MAX (64,000). */
export const CONVERSATION_V2_PAYLOAD_CHARS_MAX = 60_000;
export const CONVERSATION_V2_INSTRUCTIONS_MAX = 8;

export function conversationV2Enabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[CORE_CONVERSATION_V2_FLAG] === 'true';
}

export interface ConversationV2Message {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** Owner-confirmed preferences, knowledge or instruction-folder excerpts. */
export interface ConversationV2Instruction {
  readonly label: string;
  readonly text: string;
}

export interface ConversationV2Payload {
  readonly v: 2;
  readonly message: string;
  readonly history: readonly ConversationV2Message[];
  readonly instructions: readonly ConversationV2Instruction[];
}

export interface AssembledConversationV2 {
  readonly payload: ConversationV2Payload;
  /** The JSON stored in the queue row (signals.extractedData). */
  readonly json: string;
  /** Request ids whose text is copied into the payload, oldest first. */
  readonly included: string[];
  readonly historyTokens: number;
  /** Message, history and instructions, estimated. The worker adds its system prompt. */
  readonly contextTokens: number;
}

const encoder = new TextEncoder();

/** About four bytes per token for English text; rounded up. An estimate for budgeting only. */
export function estimateTokens(text: string): number {
  return Math.ceil(encoder.encode(text).length / 4);
}

function turnMessages(turn: ContextTurn): ConversationV2Message[] {
  const messages: ConversationV2Message[] = [];
  const owner = turn.message?.trim();
  const answer = turn.answer?.trim();
  if (owner) messages.push({ role: 'user', content: owner });
  if (answer) messages.push({ role: 'assistant', content: answer });
  return messages;
}

/**
 * The v2 payload for one ask. recent is newest first (as recentConversationTurns returns
 * it). Turns are added newest first while they fit the budget, then presented oldest first.
 */
export function assembleConversationV2(
  message: string,
  recent: readonly ContextTurn[],
  instructions: readonly ConversationV2Instruction[] = [],
  budget: number = CONVERSATION_V2_HISTORY_TOKEN_BUDGET,
): AssembledConversationV2 {
  const picked: { requestId: string; messages: ConversationV2Message[]; tokens: number }[] = [];
  let used = 0;
  for (const turn of recent.slice(0, CONVERSATION_V2_CONTEXT_TURNS)) {
    const messages = turnMessages(turn);
    if (messages.length === 0) continue;
    const tokens = messages.reduce((sum, item) => sum + estimateTokens(item.content) + 4, 0);
    if (used + tokens > budget) break;
    picked.push({ requestId: turn.requestId, messages, tokens });
    used += tokens;
  }
  const kept = instructions.slice(0, CONVERSATION_V2_INSTRUCTIONS_MAX);
  const build = () => {
    const ordered = [...picked].reverse();
    const payload: ConversationV2Payload = {
      v: CONVERSATION_V2_VERSION,
      message,
      history: ordered.flatMap((item) => item.messages),
      instructions: kept,
    };
    return { payload, json: JSON.stringify(payload), ordered };
  };
  let built = build();
  while (built.json.length > CONVERSATION_V2_PAYLOAD_CHARS_MAX && picked.length > 0) {
    const dropped = picked.pop();
    used -= dropped?.tokens ?? 0;
    built = build();
  }
  const instructionTokens = kept.reduce(
    (sum, item) => sum + estimateTokens(item.label) + estimateTokens(item.text),
    0,
  );
  return {
    payload: built.payload,
    json: built.json,
    included: built.ordered.map((item) => item.requestId),
    historyTokens: used,
    contextTokens: used + estimateTokens(message) + instructionTokens,
  };
}
