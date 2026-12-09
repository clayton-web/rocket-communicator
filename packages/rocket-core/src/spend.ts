/** OD-3 ceilings. These are limits, not targets. One source for the named constants. */
export const TASK_LIMIT_USD = 0.5;
export const MONTH_LIMIT_USD = 50;
export const MAX_AI_STEPS = 25;

/**
 * Provider-call accounting for one run.
 * 1 classification + 25 loop planning calls + 1 schema re-plan = 27.
 */
export const MAX_CLASSIFICATION_CALLS = 1;
export const MAX_PLANNING_CALLS = MAX_AI_STEPS;
export const MAX_REPLAN_CALLS = 1;
export const MAX_PROVIDER_CALLS_PER_RUN =
  MAX_CLASSIFICATION_CALLS + MAX_PLANNING_CALLS + MAX_REPLAN_CALLS;

/** A prompt over this many UTF-8 bytes is refused before dispatch. */
export const MAX_PROMPT_BYTES = 12_000;
/** Sent as max_completion_tokens and reserved on every call. */
export const MAX_COMPLETION_TOKENS = 512;
/**
 * Bytes in the maximal gpt-6-luna planner request that are not the user prompt.
 * Measured from the serialized Chat Completions body: 230 bytes of JSON framing
 * and the system message. A BPE token is at least one UTF-8 byte, so tokens of
 * the message text cannot exceed those bytes. The JSON structure that is not
 * message text is larger than the chat template's special tokens for this
 * two-message request, so reserving the whole body byte count is an upper bound
 * on input tokens. There is no estimated-token margin.
 */
export const PROVIDER_FRAMING_TOKENS = 230;
export const PROVIDER_CALL_TIMEOUT_MS = 20_000;
export const BROWSER_ACTION_TIMEOUT_MS = 10_000;
export const PRICING_VERSION = 'openai-2026-12-07';

export interface SpendCeilings {
  readonly taskUsd: number;
  readonly organizationMonthUsd: number;
  readonly globalMonthUsd: number;
  /** S2 aggregate ceiling on the single local ledger. Null means no extra cap. */
  readonly evaluationUsd: number | null;
}

export const OD3_CEILINGS: SpendCeilings = {
  taskUsd: TASK_LIMIT_USD,
  organizationMonthUsd: MONTH_LIMIT_USD,
  globalMonthUsd: MONTH_LIMIT_USD,
  evaluationUsd: null,
};

export const COMMITMENT_STATES = ['outstanding', 'settled', 'released', 'uncertain'] as const;
export type CommitmentState = (typeof COMMITMENT_STATES)[number];

export const CALL_CLASSES = ['classification', 'planning', 'retry', 'replan', 'resumed'] as const;
export type CallClass = (typeof CALL_CLASSES)[number];

export interface ModelPrice {
  readonly inputUsdPerToken: number;
  readonly outputUsdPerToken: number;
}

export function tokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 1;
  return Math.max(1, Math.ceil(chars / 4));
}

export function promptByteLength(prompt: string): number {
  return Buffer.byteLength(prompt, 'utf8');
}

export type ReservationQuote =
  | {
      readonly ok: true;
      readonly usd: number;
      readonly inputTokens: number;
      readonly outputTokens: number;
    }
  | { readonly ok: false; readonly reason: 'unknown_price' | 'prompt_bound' };

function priceFinite(price: ModelPrice | null): price is ModelPrice {
  return (
    price !== null &&
    Number.isFinite(price.inputUsdPerToken) &&
    Number.isFinite(price.outputUsdPerToken) &&
    price.inputUsdPerToken >= 0 &&
    price.outputUsdPerToken >= 0
  );
}

/**
 * Provable pre-dispatch reservation. Input tokens are the byte upper bound
 * (12,000) plus a fixed framing allowance, not an estimate of the prompt and
 * not a 1.5x margin. Output tokens are the completion cap. An unknown price
 * or a prompt over the byte bound fails closed.
 */
export function quoteReservation(input: {
  readonly prompt: string;
  readonly price: ModelPrice | null;
}): ReservationQuote {
  if (!priceFinite(input.price)) return { ok: false, reason: 'unknown_price' };
  if (promptByteLength(input.prompt) > MAX_PROMPT_BYTES) {
    return { ok: false, reason: 'prompt_bound' };
  }
  const inputTokens = MAX_PROMPT_BYTES + PROVIDER_FRAMING_TOKENS;
  const outputTokens = MAX_COMPLETION_TOKENS;
  return {
    ok: true,
    usd: inputTokens * input.price.inputUsdPerToken + outputTokens * input.price.outputUsdPerToken,
    inputTokens,
    outputTokens,
  };
}

/**
 * Upper-bound reservation. `promptChars` over the byte cap fails closed.
 * The reserved input is the provable bound, not `promptChars / 4`.
 */
export function conservativeReservationUsd(input: {
  readonly promptChars: number;
  readonly maxOutputTokens: number;
  readonly price: ModelPrice | null;
}): number | null {
  if (!Number.isFinite(input.promptChars) || input.promptChars > MAX_PROMPT_BYTES) return null;
  if (!Number.isFinite(input.maxOutputTokens) || input.maxOutputTokens < 0) return null;
  const quote = quoteReservation({ prompt: '', price: input.price });
  return quote.ok ? quote.usd : null;
}

/** gpt-6-luna published rates used by the S2 price table. Unknown models are absent. */
export const MODEL_PRICE_TABLE: Readonly<Record<string, ModelPrice>> = {
  'gpt-6-luna': {
    inputUsdPerToken: 0.1 / 1_000_000,
    outputUsdPerToken: 0.5 / 1_000_000,
  },
};

export function resolveModelPrice(
  modelId: string,
  overrides?: Readonly<Record<string, ModelPrice>> | null,
): { readonly price: ModelPrice; readonly pricingVersion: string } | null {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, modelId)) {
    const price = overrides[modelId];
    if (!price || !priceFinite(price)) return null;
    return { price, pricingVersion: 'caller-price' };
  }
  const listed = MODEL_PRICE_TABLE[modelId];
  if (!listed) return null;
  return { price: listed, pricingVersion: PRICING_VERSION };
}

/** min(20s, remaining active budget). Zero means the call must not be sent. */
export function providerTimeoutMs(remainingActiveMs: number): number {
  if (!Number.isFinite(remainingActiveMs) || remainingActiveMs <= 0) return 0;
  return Math.min(PROVIDER_CALL_TIMEOUT_MS, remainingActiveMs);
}

export function calculatedCostUsd(input: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly price: ModelPrice;
}): number {
  return (
    input.inputTokens * input.price.inputUsdPerToken +
    input.outputTokens * input.price.outputUsdPerToken
  );
}

export interface CommitmentAmount {
  readonly state: CommitmentState | null;
  readonly amount: number | null;
}

/** Settled, outstanding, and uncertain each count once. Released rows do not. */
export function countedCommitmentUsd(rows: readonly CommitmentAmount[]): number {
  let total = 0;
  for (const row of rows) {
    if (row.state === 'released' || row.state === null) continue;
    if (row.state === 'outstanding' || row.state === 'settled' || row.state === 'uncertain') {
      total += row.amount ?? 0;
    }
  }
  return total;
}

export type LimitRefusal = 'task' | 'organization_month' | 'global_month' | 'evaluation';

export function withinSpendLimits(input: {
  readonly taskUsd: number;
  readonly organizationMonthUsd: number;
  readonly globalMonthUsd: number;
  readonly reservationUsd: number;
  readonly ceilings?: SpendCeilings;
}): { ok: true } | { ok: false; reason: LimitRefusal } {
  const ceilings = input.ceilings ?? OD3_CEILINGS;
  if (input.taskUsd + input.reservationUsd > ceilings.taskUsd) {
    return { ok: false, reason: 'task' };
  }
  if (input.organizationMonthUsd + input.reservationUsd > ceilings.organizationMonthUsd) {
    return { ok: false, reason: 'organization_month' };
  }
  if (input.globalMonthUsd + input.reservationUsd > ceilings.globalMonthUsd) {
    return { ok: false, reason: 'global_month' };
  }
  if (
    ceilings.evaluationUsd !== null &&
    input.globalMonthUsd + input.reservationUsd > ceilings.evaluationUsd
  ) {
    return { ok: false, reason: 'evaluation' };
  }
  return { ok: true };
}

/** UTC calendar month containing `now`. */
export function utcMonthWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}
