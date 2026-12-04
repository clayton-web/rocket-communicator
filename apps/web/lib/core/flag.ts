/** Server-side Core flag. Off unless the process explicitly sets CORE_ENABLED=true. */
export function isCoreEnabled(): boolean {
  return process.env.CORE_ENABLED === 'true';
}
