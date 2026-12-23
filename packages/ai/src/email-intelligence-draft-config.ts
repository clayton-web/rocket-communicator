import { AiProviderError } from './errors.js';

export const ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI_ENV = 'ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI' as const;

export interface EmailIntelligenceDraftAiEnvConfig {
  enabled: boolean;
  apiKey: string | null;
  baseUrl: string | null;
  model: string;
}

/**
 * Read on-request EI drafting configuration (names only; never logs values).
 *
 * Default closed: ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI must be exactly "true".
 * Reuses OPENAI_API_KEY / OPENAI_BASE_URL / OPENAI_MODEL. Does not read
 * INTERPRETATION_AI_ENABLED or SUGGESTION_AI_ENABLED, so enabling drafts cannot
 * turn on shared interpretation or automatic suggestion processing.
 */
export function readEmailIntelligenceDraftAiEnvConfig(
  env: NodeJS.ProcessEnv = process.env,
): EmailIntelligenceDraftAiEnvConfig {
  const enabled = env[ENABLE_EMAIL_INTELLIGENCE_DRAFT_AI_ENV] === 'true';
  const apiKey =
    typeof env.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY.length > 0
      ? env.OPENAI_API_KEY
      : null;
  const baseUrl =
    typeof env.OPENAI_BASE_URL === 'string' && env.OPENAI_BASE_URL.length > 0
      ? env.OPENAI_BASE_URL
      : null;
  const model =
    typeof env.OPENAI_MODEL === 'string' && env.OPENAI_MODEL.length > 0
      ? env.OPENAI_MODEL
      : 'gpt-4o-mini';

  return { enabled, apiKey, baseUrl, model };
}

export function assertEmailIntelligenceDraftAiConfigured(
  config: EmailIntelligenceDraftAiEnvConfig = readEmailIntelligenceDraftAiEnvConfig(),
): void {
  if (!config.enabled) {
    throw new AiProviderError(
      'AI_DISABLED',
      'configuration',
      'Email Intelligence drafting is disabled.',
    );
  }
  if (!config.apiKey) {
    throw new AiProviderError(
      'AI_MISSING_CREDENTIALS',
      'configuration',
      'AI credentials are not configured.',
    );
  }
}
