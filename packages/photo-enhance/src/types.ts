/** Output aspect: keep the source ratio, or a requested width:height ratio. */
export type OutputAspect = 'original' | `${number}:${number}` | { width: number; height: number };

export type FitMode = 'crop' | 'pad';

export type OutputFormat = 'jpeg' | 'png' | 'webp';

export interface EnhanceLimits {
  /** 0 leaves tone unchanged. 1 is the strongest allowed conventional correction. */
  readonly strength: number;
  readonly maxExposureGain: number;
  readonly maxContrast: number;
  readonly maxWhiteBalanceGain: number;
  readonly maxSaturationGain: number;
  readonly maxStraightenDegrees: number;
  readonly maxPerspectiveShiftFraction: number;
  readonly maxCropFraction: number;
}

export interface EnhanceOptions {
  readonly strength?: number;
  readonly outputAspect?: OutputAspect;
  /** Crop is the default when the requested ratio differs. Pad only when explicitly requested. */
  readonly fit?: FitMode;
  readonly straighten?: boolean;
  readonly perspective?: boolean;
  readonly maxStraightenDegrees?: number;
  readonly maxBytes?: number;
  readonly maxLongEdge?: number;
  readonly format?: OutputFormat;
  readonly jpegQuality?: number;
  readonly limits?: Partial<EnhanceLimits>;
}

export interface GeometryDecision {
  readonly applied: boolean;
  readonly reason: string;
  readonly degrees?: number;
}

export interface CropReport {
  readonly mode: 'none' | 'crop' | 'pad';
  readonly pixelsRemoved: number;
  readonly fraction: number;
  readonly padPixels: number;
}

export interface ToneReport {
  readonly exposureGain: number;
  readonly contrast: number;
  readonly whiteBalanceGains: readonly [number, number, number];
  readonly saturationGain: number;
}

export interface EnhanceReport {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
  readonly sourceAspectRatio: number;
  readonly straighten: GeometryDecision;
  readonly perspective: GeometryDecision;
  readonly crop: CropReport;
  readonly tone: ToneReport;
  readonly uniformScale: number;
  readonly durationMs: number;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly format: OutputFormat;
}

export interface EnhanceResult {
  readonly bytes: Uint8Array;
  readonly contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly report: EnhanceReport;
}

export interface EnhanceBatchItem {
  readonly id: string;
  readonly bytes: Uint8Array;
  readonly fileName?: string;
}

export interface EnhanceBatchSuccess {
  readonly id: string;
  readonly ok: true;
  readonly result: EnhanceResult;
}

export interface EnhanceBatchFailure {
  readonly id: string;
  readonly ok: false;
  readonly error: string;
}

export type EnhanceBatchResult = EnhanceBatchSuccess | EnhanceBatchFailure;

export class PhotoEnhanceError extends Error {
  readonly code:
    'empty' | 'too_large' | 'unsupported' | 'decode_failed' | 'invalid_options' | 'same_path';

  constructor(code: PhotoEnhanceError['code'], message: string) {
    super(message);
    this.name = 'PhotoEnhanceError';
    this.code = code;
  }
}
