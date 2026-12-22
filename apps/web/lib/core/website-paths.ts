/** Browser paths used when Rocket Core is served under the `/core` website prefix. */

export const CORE_LOGIN_PATH = '/core/login';
export const CORE_CALLBACK_PATH = '/core/auth/callback';
export const CORE_SIGN_OUT_PATH = '/core/auth/sign-out';
export const CORE_API_PREFIX = '/core/api/v1/core';

export function coreLoginHref(nextPath = '/core'): string {
  return `${CORE_LOGIN_PATH}?next=${encodeURIComponent(nextPath)}`;
}
