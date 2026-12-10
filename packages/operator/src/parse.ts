import type { ComputerProvider, ParseResult } from './action.js';
import { parseAnthropic } from './providers/anthropic.js';
import { parseGemini } from './providers/gemini.js';
import { parseGrok } from './providers/grok.js';
import { parseOpenAi } from './providers/openai.js';

export function parseComputerResponse(provider: ComputerProvider, value: unknown): ParseResult {
  if (provider === 'openai') return parseOpenAi(value);
  if (provider === 'anthropic') return parseAnthropic(value);
  if (provider === 'gemini') return parseGemini(value);
  return parseGrok(value);
}
