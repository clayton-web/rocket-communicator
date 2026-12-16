/**
 * Single-user scope (activation condition, Director ruling pt8u §B).
 *
 * The Workspace domain allowlist admits any account in the owner's Google Workspace,
 * and every admitted user is mapped into the single Owner organization. Until Core
 * isolates users inside one organization, production admits exactly one Supabase user:
 * OWNER_USER_ID.
 *
 * - Set: only that user id is admitted, everywhere the Owner is resolved.
 * - Unset in Vercel Production: fail closed. Nobody is admitted, so a missing value
 *   can never silently widen access back to the whole Workspace domain.
 * - Unset outside Production (local, CI, Preview): the existing domain-only rule applies,
 *   so development and test setups keep working unchanged.
 */
export type OwnerUserPinResult =
  | { permitted: true }
  | { permitted: false; reason: 'owner_user_mismatch' | 'owner_user_unconfigured' };

export function ownerUserPinFromEnv(env: Readonly<Record<string, string | undefined>>): {
  ownerUserId: string | null;
  production: boolean;
} {
  const raw = env.OWNER_USER_ID?.trim();
  return {
    ownerUserId: raw ? raw : null,
    production: env.VERCEL_ENV === 'production',
  };
}

export function isOwnerUserPermitted(
  userId: string | null | undefined,
  pin: { ownerUserId: string | null; production: boolean },
): OwnerUserPinResult {
  if (pin.ownerUserId === null) {
    return pin.production
      ? { permitted: false, reason: 'owner_user_unconfigured' }
      : { permitted: true };
  }
  if (typeof userId !== 'string' || userId !== pin.ownerUserId) {
    return { permitted: false, reason: 'owner_user_mismatch' };
  }
  return { permitted: true };
}
