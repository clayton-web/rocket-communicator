/**
 * A partial environment for tests that pass one or two variables into a function
 * typed as `NodeJS.ProcessEnv`. The value is unchanged; only the type is.
 */
export function asProcessEnv(partial: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return partial as unknown as NodeJS.ProcessEnv;
}
