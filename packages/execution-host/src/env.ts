const ENV_NAME = /^[A-Z][A-Z0-9_]{0,80}$/;

/** Refuse connection strings and token-shaped arguments on the process command line. */
export function assertNoCredentialArgs(argv: readonly string[]): void {
  for (const arg of argv) {
    if (/postgres(ql)?:\/\//i.test(arg) || /:\/\//.test(arg) || arg.includes('eyJ')) {
      throw new Error('credentials_on_argv');
    }
  }
}

/**
 * Read a Postgres URL from the named environment variable.
 * The name is the only value this function accepts. The URL is not logged.
 */
export function databaseUrlFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  if (!ENV_NAME.test(name)) throw new Error('database_url_env_name');
  const value = env[name];
  if (typeof value !== 'string' || !/^postgres(ql)?:\/\//.test(value)) {
    throw new Error('database_url_missing');
  }
  return value;
}

export const DATABASE_URL_ENV = 'ROCKET_EXECUTION_DATABASE_URL';
