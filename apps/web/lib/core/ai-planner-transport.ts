import { completePlannerTransportRequest } from '@aicaa/ai';

/**
 * S1 planner transport refuses a live endpoint.
 * S2 live mode is a separate gate: ROCKET_CORE_S2_LIVE=1 and a key name
 * present in the environment handed to the runner. This module never logs
 * that value. Stage A tests pass an injected fetch and do not read a key file.
 */
export const S2_LIVE_ENV = 'ROCKET_CORE_S2_LIVE';
export const S2_KEY_ENV = 'ROCKET_CORE_AI_API_KEY';
export const S2_MODEL_ENV = 'ROCKET_CORE_AI_MODEL';

export function s2LiveConfigured(env: Readonly<Record<string, string | undefined>>): boolean {
  return (
    env[S2_LIVE_ENV] === '1' && typeof env[S2_KEY_ENV] === 'string' && env[S2_KEY_ENV].length > 0
  );
}

export function assertS1MockPlanner(input: {
  readonly liveEndpoint?: string | null;
  readonly liveAuthorized?: boolean;
}): void {
  if (input.liveEndpoint && !input.liveAuthorized) {
    throw new Error('Rocket Core live provider calls are not authorized in S1.');
  }
}

export function createS1Planner(input: {
  readonly liveEndpoint?: string | null;
  readonly liveAuthorized?: boolean;
  readonly script: (prompt: string, signal?: AbortSignal) => Promise<unknown> | unknown;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number } | null;
}): (
  prompt: string,
  signal?: AbortSignal,
) => Promise<{
  action: unknown;
  usage: { inputTokens: number; outputTokens: number; source?: 'provider' | 'estimated' } | null;
  model: string | null;
}> {
  assertS1MockPlanner(input);
  const usage = input.usage === undefined ? null : input.usage;
  return async (prompt: string, signal?: AbortSignal) => {
    if (signal?.aborted) throw new Error('provider_timeout');
    const action = await input.script(prompt, signal);
    if (signal?.aborted) throw new Error('provider_timeout');
    if (
      action !== null &&
      typeof action === 'object' &&
      'action' in action &&
      'usage' in action &&
      !('type' in action)
    ) {
      const wrapped = action as {
        action: unknown;
        usage: {
          inputTokens: number;
          outputTokens: number;
          source?: 'provider' | 'estimated';
        } | null;
        model?: string | null;
      };
      return {
        action: wrapped.action,
        usage: wrapped.usage
          ? { ...wrapped.usage, source: wrapped.usage.source ?? 'estimated' }
          : null,
        model: wrapped.model ?? null,
      };
    }
    return {
      action,
      usage: usage ? { ...usage, source: 'estimated' as const } : null,
      model: null,
    };
  };
}

export interface PlannerTransportRequest {
  readonly apiKey: string;
  readonly model: string;
  readonly prompt: string;
  readonly timeoutMs: number;
  readonly fetchImpl: typeof fetch;
  readonly baseUrl?: string;
  readonly signal?: AbortSignal;
  readonly maxCompletionTokens?: number;
  readonly omitTemperature?: boolean;
  readonly reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
}

/**
 * One planner call through the shared transport. Tests inject fetch.
 * The key is placed only on the request and is not returned.
 */
export async function completePlannerJson(input: PlannerTransportRequest): Promise<{
  action: unknown;
  model: string;
  usage: { inputTokens: number; outputTokens: number; source: 'provider' } | null;
}> {
  const completion = await completePlannerTransportRequest({
    apiKey: input.apiKey,
    model: input.model,
    prompt: input.prompt,
    timeoutMs: input.timeoutMs,
    fetchImpl: input.fetchImpl,
    baseUrl: input.baseUrl,
    signal: input.signal,
    maxCompletionTokens: input.maxCompletionTokens,
    omitTemperature: input.omitTemperature,
    reasoningEffort: input.reasoningEffort,
  });
  const usage =
    completion.usage.inputTokens !== null && completion.usage.outputTokens !== null
      ? {
          inputTokens: completion.usage.inputTokens,
          outputTokens: completion.usage.outputTokens,
          source: 'provider' as const,
        }
      : null;
  return { action: completion.parsed, model: completion.model, usage };
}
