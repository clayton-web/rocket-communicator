/**
 * Public origins that may complete Rocket Core browser sign-in.
 *
 * `/login` continues to build its callback from `NEXT_PUBLIC_APP_URL`. `/core/login` uses the
 * browser origin when that origin is the configured app URL, a local development host, or the
 * Rocket Logic website. Any other origin falls back to `NEXT_PUBLIC_APP_URL`.
 *
 * The website hosts are listed here so a reverse-proxy deployment can keep the session on
 * rocketlogic.ca without changing production environment variables in this preparation step.
 */
const ROCKETLOGIC_HOSTS = new Set(['rocketlogic.ca', 'www.rocketlogic.ca']);

function parseOrigin(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function isAllowedCorePublicOrigin(origin: string, appUrl: string): boolean {
  const candidate = parseOrigin(origin);
  const app = parseOrigin(appUrl);
  if (!candidate || !app) {
    return false;
  }
  if (candidate.origin === app.origin) {
    return true;
  }
  if (
    (candidate.hostname === 'localhost' || candidate.hostname === '127.0.0.1') &&
    (candidate.protocol === 'http:' || candidate.protocol === 'https:')
  ) {
    return true;
  }
  return candidate.protocol === 'https:' && ROCKETLOGIC_HOSTS.has(candidate.hostname);
}

/** Browser origin for `/core/login`, or the configured app URL when the origin is not allowed. */
export function resolveCoreBrowserOrigin(
  appUrl: string,
  browserOrigin: string | undefined,
): string {
  if (browserOrigin && isAllowedCorePublicOrigin(browserOrigin, appUrl)) {
    return browserOrigin.replace(/\/$/, '');
  }
  return appUrl.replace(/\/$/, '');
}
