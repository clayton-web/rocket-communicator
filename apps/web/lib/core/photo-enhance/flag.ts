/**
 * Conventional photo enhancement on the photo-edit path.
 * Off unless CORE_CONVENTIONAL_PHOTO_ENHANCE is exactly "true".
 * The default leaves the existing relay photo-edit behaviour unchanged.
 */
export function isConventionalPhotoEnhanceEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env.CORE_CONVENTIONAL_PHOTO_ENHANCE === 'true';
}
