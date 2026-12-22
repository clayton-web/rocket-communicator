import { parseAspect, type ResolvedOptions } from './limits.js';
import { cropRaster, padRaster, type Raster } from './raster.js';
import type { CropReport } from './types.js';

const RATIO_EPSILON = 0.004;

export function applyOutputAspect(
  raster: Raster,
  options: ResolvedOptions,
): { raster: Raster; crop: CropReport } {
  const target = parseAspect(options.outputAspect);
  if (target === null) {
    return {
      raster,
      crop: { mode: 'none', pixelsRemoved: 0, fraction: 0, padPixels: 0 },
    };
  }
  const current = raster.width / raster.height;
  if (Math.abs(current - target) / target <= RATIO_EPSILON) {
    return {
      raster,
      crop: { mode: 'none', pixelsRemoved: 0, fraction: 0, padPixels: 0 },
    };
  }

  if (options.fit === 'pad') {
    let width = raster.width;
    let height = raster.height;
    if (current > target) {
      height = Math.max(raster.height, Math.round(raster.width / target));
    } else {
      width = Math.max(raster.width, Math.round(raster.height * target));
    }
    const padded = padRaster(raster, width, height, [18, 18, 18]);
    return {
      raster: padded,
      crop: {
        mode: 'pad',
        pixelsRemoved: 0,
        fraction: 0,
        padPixels: width * height - raster.width * raster.height,
      },
    };
  }

  let width = raster.width;
  let height = raster.height;
  if (current > target) {
    width = Math.max(1, Math.round(raster.height * target));
  } else {
    height = Math.max(1, Math.round(raster.width / target));
  }
  width = Math.min(width, raster.width);
  height = Math.min(height, raster.height);
  const left = Math.floor((raster.width - width) / 2);
  const top = Math.floor((raster.height - height) / 2);
  const cropped = cropRaster(raster, left, top, width, height);
  const pixelsRemoved = raster.width * raster.height - width * height;
  return {
    raster: cropped,
    crop: {
      mode: 'crop',
      pixelsRemoved,
      fraction: pixelsRemoved / (raster.width * raster.height),
      padPixels: 0,
    },
  };
}
