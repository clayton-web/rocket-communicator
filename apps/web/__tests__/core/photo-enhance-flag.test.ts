// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { isConventionalPhotoEnhanceEnabled } from '@/lib/core/photo-enhance/flag';

describe('conventional photo enhancement flag', () => {
  it('stays off unless CORE_CONVENTIONAL_PHOTO_ENHANCE is exactly true', () => {
    expect(isConventionalPhotoEnhanceEnabled({})).toBe(false);
    expect(isConventionalPhotoEnhanceEnabled({ CORE_CONVENTIONAL_PHOTO_ENHANCE: '1' })).toBe(false);
    expect(isConventionalPhotoEnhanceEnabled({ CORE_CONVENTIONAL_PHOTO_ENHANCE: 'TRUE' })).toBe(
      false,
    );
    expect(isConventionalPhotoEnhanceEnabled({ CORE_CONVENTIONAL_PHOTO_ENHANCE: 'true' })).toBe(
      true,
    );
  });
});
