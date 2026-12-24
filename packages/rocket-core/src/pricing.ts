/**
 * Dated price table for OpenAI gpt-6.2-sol.
 * Standard: $2.00 input, $10.00 output, $0.10 cached input, per 1M tokens.
 * Above 272K input tokens, input (including cached input) doubles and output is ×1.5.
 * Sources read 2026-12-10:
 * https://developers.openai.com/api/docs/pricing
 * https://developers.openai.com/api/docs/models/gpt-6.2-sol
 *
 * Amounts are integer nano-dollars so sums stay exact.
 */

export const NANO_PER_USD = 1_000_000_000;

export const GPT_62_SOL_PRICING = {
  provider: 'openai',
  model: 'gpt-6.2-sol',
  pricingVersion:
    '2026-12-10 https://developers.openai.com/api/docs/pricing https://developers.openai.com/api/docs/models/gpt-6.2-sol',
  longContextInputTokens: 272_000,
  inputUsdPerMillion: 2,
  cachedInputUsdPerMillion: 0.1,
  outputUsdPerMillion: 10,
} as const;

const INPUT_NANO_PER_TOKEN = 2_000;
const CACHED_NANO_PER_TOKEN = 100;
const OUTPUT_NANO_PER_TOKEN = 10_000;

export interface TokenUsage {
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
}

export interface CatalogPrice {
  readonly provider: string;
  readonly model: string;
  readonly pricingVersion: string;
  readonly longContextInputTokens: number;
  readonly inputNanoPerToken: number;
  readonly cachedNanoPerToken: number;
  readonly outputNanoPerToken: number;
}

export interface PricedUsage {
  readonly nano: number;
  readonly longContext: boolean;
  readonly pricingVersion: string;
  readonly provider: string;
  readonly model: string;
}

/** Keyed by provider and model. An unknown pair is not priced as gpt-6.2-sol. */
export const PRICE_CATALOG: readonly CatalogPrice[] = [
  {
    provider: GPT_62_SOL_PRICING.provider,
    model: GPT_62_SOL_PRICING.model,
    pricingVersion: GPT_62_SOL_PRICING.pricingVersion,
    longContextInputTokens: GPT_62_SOL_PRICING.longContextInputTokens,
    inputNanoPerToken: INPUT_NANO_PER_TOKEN,
    cachedNanoPerToken: CACHED_NANO_PER_TOKEN,
    outputNanoPerToken: OUTPUT_NANO_PER_TOKEN,
  },
];

export function catalogPrice(provider: string, model: string): CatalogPrice | null {
  return PRICE_CATALOG.find((row) => row.provider === provider && row.model === model) ?? null;
}

export function nanoToUsd(nano: number): number {
  return nano / NANO_PER_USD;
}

export function usdToNano(usd: number): number {
  return Math.round(usd * NANO_PER_USD);
}

function finiteTokenCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/** `inputTokens` is the total input, and `cachedInputTokens` is the cached subset. */
export function priceUsage(provider: string, model: string, usage: TokenUsage): PricedUsage {
  const row = catalogPrice(provider, model);
  if (!row) throw new Error('unpriced');
  const { inputTokens, cachedInputTokens, outputTokens } = usage;
  if (
    !finiteTokenCount(inputTokens) ||
    !finiteTokenCount(cachedInputTokens) ||
    !finiteTokenCount(outputTokens) ||
    cachedInputTokens > inputTokens
  ) {
    throw new Error('usage');
  }
  const longContext = inputTokens > row.longContextInputTokens;
  const inputRate = longContext ? row.inputNanoPerToken * 2 : row.inputNanoPerToken;
  const cachedRate = longContext ? row.cachedNanoPerToken * 2 : row.cachedNanoPerToken;
  const outputRate = longContext ? row.outputNanoPerToken * 1.5 : row.outputNanoPerToken;
  const uncached = inputTokens - cachedInputTokens;
  const nano = uncached * inputRate + cachedInputTokens * cachedRate + outputTokens * outputRate;
  if (!Number.isSafeInteger(nano)) throw new Error('usage');
  return {
    nano,
    longContext,
    pricingVersion: row.pricingVersion,
    provider: row.provider,
    model: row.model,
  };
}

export function priceGpt62Sol(usage: TokenUsage): PricedUsage {
  return priceUsage(GPT_62_SOL_PRICING.provider, GPT_62_SOL_PRICING.model, usage);
}

/** OpenAI web search: $10.00 / 1k calls. Search content tokens stay in model usage. */
export const WEB_SEARCH_NANO_PER_CALL = 10_000_000;

export function webSearchFeeNano(calls: number): number {
  if (!Number.isSafeInteger(calls) || calls < 0) throw new Error('usage');
  const nano = calls * WEB_SEARCH_NANO_PER_CALL;
  if (!Number.isSafeInteger(nano)) throw new Error('usage');
  return nano;
}

/**
 * Worst-case reservation for one model call: uncached input plus the output cap,
 * multiplied by concurrency and retries. Cached input is cheaper, so it is not used here.
 * An unknown model or a non-positive multiplier throws; callers refuse the call.
 */
export function maxReservationNano(input: {
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly maxOutputTokens: number;
  readonly concurrency: number;
  readonly retries: number;
}): PricedUsage {
  if (
    !Number.isSafeInteger(input.concurrency) ||
    input.concurrency < 1 ||
    !Number.isSafeInteger(input.retries) ||
    input.retries < 1 ||
    !Number.isSafeInteger(input.maxOutputTokens) ||
    input.maxOutputTokens < 1
  ) {
    throw new Error('reservation');
  }
  const priced = priceUsage(input.provider, input.model, {
    inputTokens: input.inputTokens,
    cachedInputTokens: 0,
    outputTokens: input.maxOutputTokens,
  });
  const nano = priced.nano * input.concurrency * input.retries;
  if (!Number.isSafeInteger(nano)) throw new Error('reservation');
  return { ...priced, nano };
}
