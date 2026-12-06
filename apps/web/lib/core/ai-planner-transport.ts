/**
 * S1 planner transport. It never calls a provider.
 * A live endpoint is refused before any fetch.
 */
export function assertS1MockPlanner(input: { readonly liveEndpoint?: string | null }): void {
  if (input.liveEndpoint) {
    throw new Error('Rocket Core live provider calls are not authorized in S1.');
  }
}

export function createS1Planner(input: {
  readonly liveEndpoint?: string | null;
  readonly script: (prompt: string) => Promise<unknown> | unknown;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number } | null;
}): (prompt: string) => Promise<{
  action: unknown;
  usage: { inputTokens: number; outputTokens: number } | null;
}> {
  assertS1MockPlanner(input);
  const usage = input.usage === undefined ? { inputTokens: 8, outputTokens: 4 } : input.usage;
  return async (prompt: string) => {
    const action = await input.script(prompt);
    return { action, usage };
  };
}
