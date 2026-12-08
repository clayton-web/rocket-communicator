import { buildInvalidOutputFingerprint } from '../diagnostics.js';
import { AiProviderError } from '../errors.js';
import { looksLikeProsePolicyRefusal, parseModelJsonText } from '../validate.js';

/** Shared OpenAI-compatible Chat Completions transport config. */
export interface OpenAiCompatibleTransportConfig {
  apiKey: string;
  baseUrl?: string;
  model: string;
  /** Request timeout in ms. */
  timeoutMs?: number;
  /** Max completion tokens (bounds runaway output). */
  maxTokens?: number;
  /** Soft input truncation bound. */
  maxInputChars?: number;
  policyVersion?: string;
  /** Injected fetch for tests. */
  fetchImpl?: typeof fetch;
  /**
   * When set, the body sends max_completion_tokens and omits max_tokens.
   * Unset keeps max_tokens so existing communicators are unchanged.
   */
  maxCompletionTokens?: number;
  /** When true, temperature is omitted. Default keeps temperature 0. */
  omitTemperature?: boolean;
  /** Sent only when set. */
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  /** Aborts the request together with the timeout. */
  signal?: AbortSignal;
}

export type ResolvedOpenAiCompatibleTransportConfig = Required<
  Pick<
    OpenAiCompatibleTransportConfig,
    'apiKey' | 'model' | 'timeoutMs' | 'policyVersion' | 'maxTokens' | 'maxInputChars'
  >
> &
  Pick<
    OpenAiCompatibleTransportConfig,
    | 'baseUrl'
    | 'fetchImpl'
    | 'maxCompletionTokens'
    | 'omitTemperature'
    | 'reasoningEffort'
    | 'signal'
  >;

export function resolveOpenAiCompatibleTransportConfig(
  config: OpenAiCompatibleTransportConfig,
  defaults: { maxTokens: number; maxInputChars: number; policyVersion: string },
): ResolvedOpenAiCompatibleTransportConfig {
  if (!config.apiKey) {
    throw new AiProviderError(
      'AI_MISSING_CREDENTIALS',
      'configuration',
      'AI credentials are not configured.',
    );
  }
  return {
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    model: config.model,
    timeoutMs: config.timeoutMs ?? 25_000,
    maxTokens: config.maxTokens ?? defaults.maxTokens,
    maxInputChars: config.maxInputChars ?? defaults.maxInputChars,
    policyVersion: config.policyVersion ?? defaults.policyVersion,
    fetchImpl: config.fetchImpl,
    maxCompletionTokens: config.maxCompletionTokens,
    omitTemperature: config.omitTemperature,
    reasoningEffort: config.reasoningEffort,
    signal: config.signal,
  };
}

export function truncateField(value: string | null | undefined, maxChars: number): string | null {
  if (value == null) {
    return null;
  }
  if (value.length <= maxChars) {
    return value;
  }
  return value.slice(0, maxChars);
}

function readProviderErrorBody(text: string): {
  type: string | null;
  code: string | null;
} {
  try {
    const parsed = JSON.parse(text) as {
      error?: { type?: unknown; code?: unknown };
    };
    const type = typeof parsed.error?.type === 'string' ? parsed.error.type : null;
    const code = typeof parsed.error?.code === 'string' ? parsed.error.code : null;
    return { type, code };
  } catch {
    return { type: null, code: null };
  }
}

export interface OpenAiCompatibleUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface OpenAiCompatibleJsonCompletion {
  /** Parsed JSON object from message content (after fence strip / JSON parse). */
  parsed: unknown;
  /** Model id from response payload when present, otherwise configured model. */
  modelVersion: string;
  /** Same model id, named for callers that record provider and model. */
  model: string;
  /** Provider-reported token counts. Null fields mean the response omitted usage. */
  usage: OpenAiCompatibleUsage;
}

/**
 * Shared OpenAI-compatible Chat Completions transport:
 * credentials → fetch → status/error mapping → choices/refusal/content → JSON parse.
 *
 * Job-specific system/user payloads and validators remain with each provider.
 */
export const PLANNER_SYSTEM_CONTENT = 'Return one JSON object and nothing else.';

/** The Chat Completions body actually sent. Tests serialize this with no network call. */
export function buildChatCompletionBody(input: {
  readonly model: string;
  readonly systemContent: string;
  readonly userContent: string;
  readonly maxTokens?: number;
  readonly maxCompletionTokens?: number;
  readonly omitTemperature?: boolean;
  readonly reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: input.systemContent },
      { role: 'user', content: input.userContent },
    ],
  };
  if (input.omitTemperature !== true) {
    body.temperature = 0;
  }
  if (input.maxCompletionTokens !== undefined) {
    body.max_completion_tokens = input.maxCompletionTokens;
  } else if (input.maxTokens !== undefined) {
    body.max_tokens = input.maxTokens;
  }
  if (input.reasoningEffort) {
    body.reasoning_effort = input.reasoningEffort;
  }
  return body;
}

export async function completeOpenAiCompatibleJsonObject(params: {
  config: ResolvedOpenAiCompatibleTransportConfig;
  systemContent: string;
  userContent: string;
}): Promise<OpenAiCompatibleJsonCompletion> {
  const { config, systemContent, userContent } = params;
  const fetchImpl = config.fetchImpl ?? fetch;
  const base = (config.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  const url = `${base}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const onExternalAbort = () => controller.abort();
  config.signal?.addEventListener('abort', onExternalAbort);
  if (config.signal?.aborted) controller.abort();

  const body = buildChatCompletionBody({
    model: config.model,
    systemContent,
    userContent,
    maxTokens: config.maxTokens,
    maxCompletionTokens: config.maxCompletionTokens,
    omitTemperature: config.omitTemperature,
    reasoningEffort: config.reasoningEffort,
  });

  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (controller.signal.aborted) {
      throw new AiProviderError('AI_TIMEOUT', 'retryable', 'AI provider request timed out.');
    }

    if (response.status === 429) {
      const bodyText = await response.text().catch(() => '');
      const { type, code } = readProviderErrorBody(bodyText);
      const fingerprint = buildInvalidOutputFingerprint({
        providerStatus: 429,
        providerErrorType: type,
        providerErrorCode: code,
        contentPresent: false,
        contentLength: 0,
        model: config.model,
        policyVersion: config.policyVersion,
      });
      if (
        code === 'insufficient_quota' ||
        type === 'insufficient_quota' ||
        /insufficient.?quota/i.test(bodyText)
      ) {
        throw new AiProviderError(
          'AI_INSUFFICIENT_QUOTA',
          'retryable',
          'AI provider quota exhausted.',
          fingerprint,
        );
      }
      throw new AiProviderError(
        'AI_RATE_LIMIT',
        'retryable',
        'AI provider rate limited.',
        fingerprint,
      );
    }
    if (response.status >= 500) {
      throw new AiProviderError(
        'AI_PROVIDER_5XX',
        'retryable',
        'AI provider server error.',
        buildInvalidOutputFingerprint({
          providerStatus: response.status,
          contentPresent: false,
          contentLength: 0,
          model: config.model,
        }),
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new AiProviderError(
        'AI_INVALID_CREDENTIALS',
        'configuration',
        'AI provider rejected credentials.',
        buildInvalidOutputFingerprint({
          providerStatus: response.status,
          contentPresent: false,
          contentLength: 0,
          model: config.model,
        }),
      );
    }
    if (!response.ok) {
      throw new AiProviderError(
        'AI_NETWORK',
        'retryable',
        'AI provider returned an unexpected status.',
        buildInvalidOutputFingerprint({
          providerStatus: response.status,
          contentPresent: false,
          contentLength: 0,
          model: config.model,
        }),
      );
    }

    const payload = (await response.json()) as {
      id?: string;
      choices?: Array<{
        finish_reason?: string | null;
        message?: { content?: string | null; refusal?: string | null };
      }>;
      model?: string;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    };

    const choice = payload.choices?.[0];
    if (!choice) {
      throw new AiProviderError(
        'AI_UNSUPPORTED_RESPONSE',
        'retryable',
        'AI provider returned no choices.',
        buildInvalidOutputFingerprint({
          providerStatus: 200,
          contentPresent: false,
          contentLength: 0,
          schemaIssueCodes: ['no_choices'],
          model: typeof payload.model === 'string' ? payload.model : config.model,
          requestId: typeof payload.id === 'string' ? payload.id : null,
        }),
      );
    }

    const finishReason = choice.finish_reason ?? null;
    const refusal = choice.message?.refusal;
    if (typeof refusal === 'string' && refusal.length > 0) {
      throw new AiProviderError(
        'AI_POLICY_REFUSAL',
        'permanent',
        'AI provider refused the request.',
        buildInvalidOutputFingerprint({
          providerStatus: 200,
          finishReason,
          contentPresent: false,
          contentLength: 0,
          schemaIssueCodes: ['provider_refusal_field'],
          model: typeof payload.model === 'string' ? payload.model : config.model,
          requestId: typeof payload.id === 'string' ? payload.id : null,
        }),
      );
    }

    const content = choice.message?.content;
    if (typeof content !== 'string') {
      throw new AiProviderError(
        'AI_EMPTY_OUTPUT',
        'retryable',
        'AI provider returned no message content.',
        buildInvalidOutputFingerprint({
          providerStatus: 200,
          finishReason,
          contentPresent: false,
          contentLength: 0,
          schemaIssueCodes: ['null_content'],
          model: typeof payload.model === 'string' ? payload.model : config.model,
          requestId: typeof payload.id === 'string' ? payload.id : null,
        }),
      );
    }

    // Content-based refusal only for non-JSON prose (never after valid JSON object).
    if (looksLikeProsePolicyRefusal(content)) {
      throw new AiProviderError(
        'AI_POLICY_REFUSAL',
        'permanent',
        'AI provider refused the request.',
        buildInvalidOutputFingerprint({
          providerStatus: 200,
          finishReason,
          contentPresent: true,
          contentLength: content.length,
          schemaIssueCodes: ['prose_refusal'],
          model: typeof payload.model === 'string' ? payload.model : config.model,
          requestId: typeof payload.id === 'string' ? payload.id : null,
        }),
      );
    }

    const parsed = parseModelJsonText(content);
    const model = typeof payload.model === 'string' ? payload.model : config.model;
    const inputTokens =
      typeof payload.usage?.prompt_tokens === 'number' ? payload.usage.prompt_tokens : null;
    const outputTokens =
      typeof payload.usage?.completion_tokens === 'number' ? payload.usage.completion_tokens : null;
    return {
      parsed,
      modelVersion: model,
      model,
      usage: { inputTokens, outputTokens },
    };
  } catch (error) {
    if (error instanceof AiProviderError) {
      throw error;
    }
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || /aborted|timeout/i.test(error.message))
    ) {
      throw new AiProviderError('AI_TIMEOUT', 'retryable', 'AI provider request timed out.');
    }
    throw new AiProviderError('AI_NETWORK', 'retryable', 'AI provider network failure.');
  } finally {
    clearTimeout(timer);
    config.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/** Planner-facing entry. One public export. Defaults stay on the communicator path. */
export async function completePlannerTransportRequest(input: {
  apiKey: string;
  model: string;
  prompt: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  baseUrl?: string;
  signal?: AbortSignal;
  maxCompletionTokens?: number;
  omitTemperature?: boolean;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
}): Promise<OpenAiCompatibleJsonCompletion> {
  const config = resolveOpenAiCompatibleTransportConfig(
    {
      apiKey: input.apiKey,
      model: input.model,
      timeoutMs: input.timeoutMs,
      fetchImpl: input.fetchImpl,
      baseUrl: input.baseUrl,
      signal: input.signal,
      maxCompletionTokens: input.maxCompletionTokens,
      omitTemperature: input.omitTemperature,
      reasoningEffort: input.reasoningEffort,
    },
    { maxTokens: 512, maxInputChars: 12_000, policyVersion: 'rocket-core-s2' },
  );
  return completeOpenAiCompatibleJsonObject({
    config,
    systemContent: PLANNER_SYSTEM_CONTENT,
    userContent: input.prompt,
  });
}
