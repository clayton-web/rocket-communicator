import { describe, expect, it } from 'vitest';
import {
  assertSuggestionAiConfigured,
  createEmailReplyDraftProvider,
  readSuggestionAiEnvConfig,
} from '../src/config.js';
import { readInterpretationAiEnvConfig } from '../src/interpretation-config.js';

describe('EI draft configuration separation', () => {
  it('keeps automatic suggestion extraction disabled when SUGGESTION_AI_ENABLED is false', () => {
    const suggestion = readSuggestionAiEnvConfig({
      SUGGESTION_AI_ENABLED: 'false',
      INTERPRETATION_AI_ENABLED: 'true',
      OPENAI_API_KEY: 'sk-test',
    });
    expect(() => assertSuggestionAiConfigured(suggestion)).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );
  });

  it('builds an on-request draft provider from interpretation config while suggestions stay off', () => {
    const interpretation = readInterpretationAiEnvConfig({
      SUGGESTION_AI_ENABLED: 'false',
      INTERPRETATION_AI_ENABLED: 'true',
      OPENAI_API_KEY: 'sk-test',
    });
    const provider = createEmailReplyDraftProvider(interpretation);
    expect(provider).toBeTruthy();
  });

  it('refuses draft provider creation when interpretation is disabled', () => {
    const interpretation = readInterpretationAiEnvConfig({
      SUGGESTION_AI_ENABLED: 'true',
      INTERPRETATION_AI_ENABLED: 'false',
      OPENAI_API_KEY: 'sk-test',
    });
    expect(() => createEmailReplyDraftProvider(interpretation)).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );
  });
});
