// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertInterpretationAiConfigured,
  assertSuggestionAiConfigured,
  readEmailIntelligenceDraftAiEnvConfig,
  readInterpretationAiEnvConfig,
  readSuggestionAiEnvConfig,
} from '@aicaa/ai';

const original = {
  draft: process.env.ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI,
  interpretation: process.env.INTERPRETATION_AI_ENABLED,
  suggestion: process.env.SUGGESTION_AI_ENABLED,
  key: process.env.OPENAI_API_KEY,
};

afterEach(() => {
  restore('ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI', original.draft);
  restore('INTERPRETATION_AI_ENABLED', original.interpretation);
  restore('SUGGESTION_AI_ENABLED', original.suggestion);
  restore('OPENAI_API_KEY', original.key);
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

describe('EI drafting stays independent of interpretation and suggestions', () => {
  it('enables only drafting when the dedicated flag and credential are set', () => {
    process.env.ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI = 'true';
    process.env.INTERPRETATION_AI_ENABLED = 'false';
    process.env.SUGGESTION_AI_ENABLED = 'false';
    process.env.OPENAI_API_KEY = 'sk-test-local-only';

    expect(readEmailIntelligenceDraftAiEnvConfig().enabled).toBe(true);
    expect(readInterpretationAiEnvConfig().enabled).toBe(false);
    expect(() => assertInterpretationAiConfigured()).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );
    expect(() => assertSuggestionAiConfigured(readSuggestionAiEnvConfig())).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );
  });
});
