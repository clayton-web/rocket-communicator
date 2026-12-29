import { BATCH_MAX } from './limits.js';
import { enhancePhoto } from './enhance.js';
import {
  PhotoEnhanceError,
  type EnhanceBatchItem,
  type EnhanceBatchResult,
  type EnhanceOptions,
} from './types.js';

/**
 * Enhance a batch with the same options as a single photo. Failures stay per item so one
 * bad file does not discard the rest. Order matches the input.
 */
export async function enhancePhotos(
  items: readonly EnhanceBatchItem[],
  options: EnhanceOptions = {},
): Promise<EnhanceBatchResult[]> {
  if (items.length > BATCH_MAX) {
    throw new PhotoEnhanceError(
      'invalid_options',
      `A batch may contain at most ${BATCH_MAX} photos.`,
    );
  }
  const results: EnhanceBatchResult[] = [];
  for (const item of items) {
    try {
      const result = await enhancePhoto(item.bytes, options);
      results.push({ id: item.id, ok: true, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Enhancement failed.';
      results.push({ id: item.id, ok: false, error: message });
    }
  }
  return results;
}
