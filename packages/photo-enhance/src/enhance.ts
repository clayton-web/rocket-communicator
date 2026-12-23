import { decodePhoto, encodePhoto, contentTypeFor } from './codec.js';
import { applyOutputAspect } from './geometry.js';
import { resolveOptions } from './limits.js';
import { cloneRaster } from './raster.js';
import {
  applyPerspective,
  applyStraighten,
  estimatePerspective,
  estimateStraighten,
} from './straighten.js';
import { applyTone } from './tone.js';
import type { CropReport, EnhanceOptions, EnhanceResult, GeometryDecision } from './types.js';

function mergeCrop(a: CropReport, b: CropReport, sourcePixels: number): CropReport {
  const pixelsRemoved = a.pixelsRemoved + b.pixelsRemoved;
  return {
    mode: b.mode !== 'none' ? b.mode : a.mode,
    pixelsRemoved,
    fraction: sourcePixels > 0 ? pixelsRemoved / sourcePixels : 0,
    padPixels: a.padPixels + b.padPixels,
  };
}

/**
 * Enhance one photo. The input bytes are read and never modified. The result is a new buffer.
 */
export async function enhancePhoto(
  bytes: Uint8Array,
  options: EnhanceOptions = {},
): Promise<EnhanceResult> {
  const started = Date.now();
  const resolved = resolveOptions(options);
  const decoded = await decodePhoto(bytes);
  const sourceWidth = decoded.raster.width;
  const sourceHeight = decoded.raster.height;
  const sourcePixels = sourceWidth * sourceHeight;
  let raster = cloneRaster(decoded.raster);

  let straighten: GeometryDecision = { applied: false, reason: 'disabled' };
  let perspective: GeometryDecision = { applied: false, reason: 'disabled' };
  let geometryCrop: CropReport = { mode: 'none', pixelsRemoved: 0, fraction: 0, padPixels: 0 };

  if (resolved.straighten) {
    const estimate = estimateStraighten(raster, resolved.limits);
    straighten = {
      applied: estimate.applied,
      reason: estimate.reason,
      degrees: estimate.degrees,
    };
    if (estimate.applied) {
      const beforePixels = raster.width * raster.height;
      const straightened = applyStraighten(raster, estimate.rotateDegrees);
      const afterPixels = straightened.raster.width * straightened.raster.height;
      const removedFraction = Math.max(0, beforePixels - afterPixels) / Math.max(1, beforePixels);
      if (removedFraction > resolved.limits.maxCropFraction) {
        straighten = {
          applied: false,
          reason: 'straighten_crop_exceeds_bound',
          degrees: estimate.degrees,
        };
      } else {
        raster = straightened.raster;
        geometryCrop = {
          mode: 'crop',
          pixelsRemoved: Math.max(0, beforePixels - afterPixels),
          fraction: removedFraction,
          padPixels: 0,
        };
      }
    }
  }

  if (resolved.perspective) {
    const estimate = estimatePerspective(raster, resolved.limits);
    perspective = {
      applied: estimate.applied,
      reason: estimate.reason,
      degrees: estimate.degrees,
    };
    if (estimate.applied && estimate.srcQuad && estimate.dstQuad) {
      raster = applyPerspective(raster, estimate.srcQuad, estimate.dstQuad);
    }
  }

  const tone = applyTone(raster, resolved.limits);
  const aspect = applyOutputAspect(raster, resolved);
  raster = aspect.raster;

  const format = resolved.format ?? (decoded.format === 'png' ? 'png' : 'jpeg');
  const encoded = await encodePhoto(
    raster,
    format,
    resolved.jpegQuality,
    resolved.maxBytes,
    resolved.maxLongEdge,
  );

  return {
    bytes: encoded.bytes,
    contentType: contentTypeFor(format),
    report: {
      sourceWidth,
      sourceHeight,
      width: encoded.raster.width,
      height: encoded.raster.height,
      aspectRatio: encoded.raster.width / encoded.raster.height,
      sourceAspectRatio: sourceWidth / sourceHeight,
      straighten,
      perspective,
      crop: mergeCrop(geometryCrop, aspect.crop, sourcePixels),
      tone,
      uniformScale: encoded.uniformScale,
      durationMs: Date.now() - started,
      inputBytes: bytes.length,
      outputBytes: encoded.bytes.length,
      format,
    },
  };
}
