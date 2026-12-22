import { describe, expect, it } from 'vitest';
import {
  assertSuggestionAiConfigured,
  createEmailReplyDraftProvider,
  readSuggestionAiEnvConfig,
} from '../src/config.js';
import {
  assertEmailIntelligenceDraftAiConfigured,
  readEmailIntelligenceDraftAiEnvConfig,
} from '../src/email-intelligence-draft-config.js';
import {
  assertInterpretationAiConfigured,
  readInterpretationAiEnvConfig,
} from '../src/interpretation-config.js';

describe('EI draft configuration separation', () => {
  const draftOnlyEnv = {
    ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI: 'true',
    INTERPRETATION_AI_ENABLED: 'false',
    SUGGESTION_AI_ENABLED: 'false',
    OPENAI_API_KEY: 'sk-test',
  };

  it('enables on-request drafting without enabling interpretation or suggestions', () => {
    const draft = readEmailIntelligenceDraftAiEnvConfig(draftOnlyEnv);
    expect(() => assertEmailIntelligenceDraftAiConfigured(draft)).not.toThrow();
    expect(createEmailReplyDraftProvider(draft)).toBeTruthy();

    const interpretation = readInterpretationAiEnvConfig(draftOnlyEnv);
    expect(interpretation.enabled).toBe(false);
    expect(() => assertInterpretationAiConfigured(interpretation)).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );

    const suggestion = readSuggestionAiEnvConfig(draftOnlyEnv);
    expect(() => assertSuggestionAiConfigured(suggestion)).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );
  });

  it('keeps drafting closed unless ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI is exactly true', () => {
    const interpretationOn = readEmailIntelligenceDraftAiEnvConfig({
      INTERPRETATION_AI_ENABLED: 'true',
      SUGGESTION_AI_ENABLED: 'true',
      OPENAI_API_KEY: 'sk-test',
    });
    expect(interpretationOn.enabled).toBe(false);
    expect(() => createEmailReplyDraftProvider(interpretationOn)).toThrow(
      expect.objectContaining({ code: 'AI_DISABLED' }),
    );
  });

  it('refuses draft provider creation when the dedicated flag is on but credentials are missing', () => {
    const draft = readEmailIntelligenceDraftAiEnvConfig({
      ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI: 'true',
      OPENAI_API_KEY: '',
    });
    expect(() => createEmailReplyDraftProvider(draft)).toThrow(
      expect.objectContaining({ code: 'AI_MISSING_CREDENTIALS' }),
    );
  });
});
