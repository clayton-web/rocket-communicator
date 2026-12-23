import type { EnhanceLimits, EnhanceOptions, OutputFormat } from './types.js';
import { PhotoEnhanceError } from './types.js';

/** Matches Rocket Core attachment size. Dashboard uploads are smaller (3 MB after resize). */
export const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_INPUT_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_PIXELS = 40_000_000;
export const BATCH_MAX = 20;

export const DEFAULT_LIMITS: EnhanceLimits = {
  strength: 0.7,
  maxExposureGain: 1.45,
  maxContrast: 1.16,
  maxWhiteBalanceGain: 1.18,
  maxSaturationGain: 1.08,
  maxStraightenDegrees: 6,
  maxPerspectiveShiftFraction: 0.035,
  maxCropFraction: 0.12,
};

export interface ResolvedOptions {
  readonly limits: EnhanceLimits;
  readonly outputAspect: EnhanceOptions['outputAspect'];
  readonly fit: 'crop' | 'pad';
  readonly straighten: boolean;
  readonly perspective: boolean;
  readonly maxBytes: number;
  readonly maxLongEdge: number | null;
  readonly format: OutputFormat | null;
  readonly jpegQuality: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function resolveOptions(options: EnhanceOptions = {}): ResolvedOptions {
  const strength = options.strength ?? options.limits?.strength ?? DEFAULT_LIMITS.strength;
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
    throw new PhotoEnhanceError('invalid_options', 'strength must be between 0 and 1.');
  }
  const maxStraightenDegrees =
    options.maxStraightenDegrees ??
    options.limits?.maxStraightenDegrees ??
    DEFAULT_LIMITS.maxStraightenDegrees;
  if (
    !Number.isFinite(maxStraightenDegrees) ||
    maxStraightenDegrees < 0 ||
    maxStraightenDegrees > 12
  ) {
    throw new PhotoEnhanceError(
      'invalid_options',
      'maxStraightenDegrees must be between 0 and 12.',
    );
  }
  const fit = options.fit ?? 'crop';
  if (fit !== 'crop' && fit !== 'pad') {
    throw new PhotoEnhanceError('invalid_options', 'fit must be crop or pad.');
  }
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 1024) {
    throw new PhotoEnhanceError('invalid_options', 'maxBytes must be an integer of at least 1024.');
  }
  const jpegQuality = options.jpegQuality ?? 88;
  if (!Number.isFinite(jpegQuality) || jpegQuality < 60 || jpegQuality > 95) {
    throw new PhotoEnhanceError('invalid_options', 'jpegQuality must be between 60 and 95.');
  }
  return {
    limits: {
      strength,
      maxExposureGain: clamp(
        options.limits?.maxExposureGain ?? DEFAULT_LIMITS.maxExposureGain,
        1,
        1.8,
      ),
      maxContrast: clamp(options.limits?.maxContrast ?? DEFAULT_LIMITS.maxContrast, 1, 1.3),
      maxWhiteBalanceGain: clamp(
        options.limits?.maxWhiteBalanceGain ?? DEFAULT_LIMITS.maxWhiteBalanceGain,
        1,
        1.35,
      ),
      maxSaturationGain: clamp(
        options.limits?.maxSaturationGain ?? DEFAULT_LIMITS.maxSaturationGain,
        1,
        1.2,
      ),
      maxStraightenDegrees,
      maxPerspectiveShiftFraction: clamp(
        options.limits?.maxPerspectiveShiftFraction ?? DEFAULT_LIMITS.maxPerspectiveShiftFraction,
        0,
        0.06,
      ),
      maxCropFraction: clamp(
        options.limits?.maxCropFraction ?? DEFAULT_LIMITS.maxCropFraction,
        0,
        0.25,
      ),
    },
    outputAspect: options.outputAspect ?? 'original',
    fit,
    straighten: options.straighten ?? true,
    perspective: options.perspective ?? true,
    maxBytes,
    maxLongEdge: options.maxLongEdge ?? null,
    format: options.format ?? null,
    jpegQuality,
  };
}

export function parseAspect(aspect: EnhanceOptions['outputAspect']): number | null {
  if (aspect === undefined || aspect === 'original') return null;
  if (typeof aspect === 'object') {
    if (!(aspect.width > 0) || !(aspect.height > 0)) {
      throw new PhotoEnhanceError('invalid_options', 'outputAspect dimensions must be positive.');
    }
    return aspect.width / aspect.height;
  }
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect);
  if (!match) {
    throw new PhotoEnhanceError('invalid_options', 'outputAspect must be original or W:H.');
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!(width > 0) || !(height > 0)) {
    throw new PhotoEnhanceError('invalid_options', 'outputAspect must be original or W:H.');
  }
  return width / height;
}
