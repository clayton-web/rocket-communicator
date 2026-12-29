/** Queue producer gate: development-only, explicitly configured owner and organization. */
export function messagesAccessForOwner(
  actorId: string,
  organizationId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return (
    env.CORE_MESSAGES_WEB_ENABLED === 'true' &&
    env.CORE_ISOLATED_DEV_HOST === 'true' &&
    Boolean(env.OWNER_USER_ID && env.OWNER_ORGANIZATION_ID) &&
    actorId === env.OWNER_USER_ID &&
    organizationId === env.OWNER_ORGANIZATION_ID
  );
}
