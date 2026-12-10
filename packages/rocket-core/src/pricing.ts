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

export interface PricedUsage {
  readonly nano: number;
  readonly longContext: boolean;
  readonly pricingVersion: string;
  readonly provider: 'openai';
  readonly model: 'gpt-6.2-sol';
}

export function nanoToUsd(nano: number): number {
  return nano / NANO_PER_USD;
}

export function usdToNano(usd: number): number {
  return Math.round(usd * NANO_PER_USD);
}

/** `inputTokens` is the total input, and `cachedInputTokens` is the cached subset. */
export function priceGpt62Sol(usage: TokenUsage): PricedUsage {
  const { inputTokens, cachedInputTokens, outputTokens } = usage;
  if (
    !Number.isInteger(inputTokens) ||
    !Number.isInteger(cachedInputTokens) ||
    !Number.isInteger(outputTokens) ||
    inputTokens < 0 ||
    cachedInputTokens < 0 ||
    outputTokens < 0 ||
    cachedInputTokens > inputTokens
  ) {
    throw new Error('usage');
  }
  const longContext = inputTokens > GPT_62_SOL_PRICING.longContextInputTokens;
  const inputRate = longContext ? INPUT_NANO_PER_TOKEN * 2 : INPUT_NANO_PER_TOKEN;
  const cachedRate = longContext ? CACHED_NANO_PER_TOKEN * 2 : CACHED_NANO_PER_TOKEN;
  const outputRate = longContext ? OUTPUT_NANO_PER_TOKEN * 1.5 : OUTPUT_NANO_PER_TOKEN;
  const uncached = inputTokens - cachedInputTokens;
  const nano = uncached * inputRate + cachedInputTokens * cachedRate + outputTokens * outputRate;
  return {
    nano,
    longContext,
    pricingVersion: GPT_62_SOL_PRICING.pricingVersion,
    provider: GPT_62_SOL_PRICING.provider,
    model: GPT_62_SOL_PRICING.model,
  };
}
