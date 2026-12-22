import type { EnhanceLimits, ToneReport } from './types.js';
import { clampByte, luminance, type Raster } from './raster.js';

interface ToneStats {
  readonly meanR: number;
  readonly meanG: number;
  readonly meanB: number;
  readonly meanY: number;
  readonly medianY: number;
  readonly neutralR: number;
  readonly neutralG: number;
  readonly neutralB: number;
  readonly neutralCount: number;
  readonly sampleCount: number;
}

function sampleStats(raster: Raster): ToneStats {
  const pixels = raster.width * raster.height;
  const step = pixels > 400_000 ? 4 : 1;
  let r = 0;
  let g = 0;
  let b = 0;
  let y = 0;
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;
  let neutralCount = 0;
  let count = 0;
  const lumas: number[] = [];
  for (let i = 0; i < pixels; i += step) {
    const o = i * 3;
    const pr = raster.data[o]!;
    const pg = raster.data[o + 1]!;
    const pb = raster.data[o + 2]!;
    const max = Math.max(pr, pg, pb);
    const min = Math.min(pr, pg, pb);
    const sat = max === 0 ? 0 : (max - min) / max;
    r += pr;
    g += pg;
    b += pb;
    const lum = luminance(pr, pg, pb);
    y += lum;
    lumas.push(lum);
    // Near-neutral pixels carry the illuminant. Foliage and sky must not drive white balance.
    if (sat < 0.18 && max > 36 && max < 236) {
      neutralR += pr;
      neutralG += pg;
      neutralB += pb;
      neutralCount += 1;
    }
    count += 1;
  }
  lumas.sort((a, b) => a - b);
  return {
    meanR: r / count,
    meanG: g / count,
    meanB: b / count,
    meanY: y / count,
    medianY: lumas[Math.floor(lumas.length / 2)] ?? y / count,
    neutralR: neutralCount > 0 ? neutralR / neutralCount : r / count,
    neutralG: neutralCount > 0 ? neutralG / neutralCount : g / count,
    neutralB: neutralCount > 0 ? neutralB / neutralCount : b / count,
    neutralCount,
    sampleCount: count,
  };
}

function boundedGain(target: number, current: number, maxGain: number): number {
  if (current < 1) return 1;
  const raw = target / current;
  return Math.min(maxGain, Math.max(1 / maxGain, raw));
}

/**
 * Conventional tone: white balance from near-neutral pixels, a bounded exposure
 * lift for dim frames, mild contrast, and a small saturation correction.
 * Strength scales every adjustment toward identity.
 */
export function applyTone(raster: Raster, limits: EnhanceLimits): ToneReport {
  const strength = limits.strength;
  if (strength <= 0) {
    return {
      exposureGain: 1,
      contrast: 1,
      whiteBalanceGains: [1, 1, 1],
      saturationGain: 1,
    };
  }

  const stats = sampleStats(raster);
  const useNeutral = stats.neutralCount >= Math.max(24, stats.sampleCount * 0.04);
  const refR = useNeutral ? stats.neutralR : stats.meanR;
  const refG = useNeutral ? stats.neutralG : stats.meanG;
  const refB = useNeutral ? stats.neutralB : stats.meanB;
  const gray = (refR + refG + refB) / 3;
  // Saturated outdoor scenes get a lighter white-balance hand.
  const wbStrength = useNeutral ? strength : strength * 0.35;
  const wb: [number, number, number] = [
    1 + (boundedGain(gray, refR, limits.maxWhiteBalanceGain) - 1) * wbStrength,
    1 + (boundedGain(gray, refG, limits.maxWhiteBalanceGain) - 1) * wbStrength,
    1 + (boundedGain(gray, refB, limits.maxWhiteBalanceGain) - 1) * wbStrength,
  ];

  let exposure = 1;
  if (stats.medianY < 112) {
    exposure = Math.min(limits.maxExposureGain, 112 / Math.max(stats.medianY, 1));
  } else if (stats.medianY < 132) {
    // Ordinary interiors are often a little dim even when the average is mid-range.
    exposure = Math.min(1.12, 132 / Math.max(stats.medianY, 1));
  } else if (stats.medianY > 168) {
    exposure = Math.max(0.92, 168 / stats.medianY);
  }
  exposure = 1 + (exposure - 1) * strength;

  const contrast = 1 + (Math.min(limits.maxContrast, 1.12) - 1) * strength;
  const saturationGain = 1 + (Math.min(limits.maxSaturationGain, 1.04) - 1) * strength;

  const pixels = raster.width * raster.height;
  for (let i = 0; i < pixels; i += 1) {
    const o = i * 3;
    let r = raster.data[o]! * wb[0];
    let g = raster.data[o + 1]! * wb[1];
    let b = raster.data[o + 2]! * wb[2];

    r = liftChannel(r, exposure);
    g = liftChannel(g, exposure);
    b = liftChannel(b, exposure);

    r = 128 + (r - 128) * contrast;
    g = 128 + (g - 128) * contrast;
    b = 128 + (b - 128) * contrast;

    const y = luminance(r, g, b);
    r = y + (r - y) * saturationGain;
    g = y + (g - y) * saturationGain;
    b = y + (b - y) * saturationGain;

    raster.data[o] = clampByte(r);
    raster.data[o + 1] = clampByte(g);
    raster.data[o + 2] = clampByte(b);
  }

  return {
    exposureGain: exposure,
    contrast,
    whiteBalanceGains: wb,
    saturationGain,
  };
}

/** Lift shadows more than highlights so windows stay photographic. */
function liftChannel(value: number, exposure: number): number {
  if (exposure === 1) return shoulder(value);
  const lifted = value * (1 + (exposure - 1) * (1 - value / 320));
  return shoulder(lifted);
}

function shoulder(value: number): number {
  if (value <= 235) return value;
  const over = value - 235;
  return 235 + over / (1 + over / 40);
}
