import { decodePhoto } from './codec.js';
import { luminance, type Raster } from './raster.js';

export interface ScaleMatch {
  readonly samples: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly anisotropy: number;
  readonly proportionsPreserved: boolean;
}

function grayAt(raster: Raster, x: number, y: number): number {
  const xx = Math.min(raster.width - 1, Math.max(0, x));
  const yy = Math.min(raster.height - 1, Math.max(0, y));
  const o = (yy * raster.width + xx) * 3;
  return luminance(raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!);
}

function patchScore(
  source: Raster,
  target: Raster,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  radius: number,
): number {
  const sourceVals: number[] = [];
  const targetVals: number[] = [];
  for (let y = -radius; y <= radius; y += 2) {
    for (let x = -radius; x <= radius; x += 2) {
      sourceVals.push(grayAt(source, sx + x, sy + y));
      targetVals.push(grayAt(target, tx + x, ty + y));
    }
  }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const sourceMean = mean(sourceVals);
  const targetMean = mean(targetVals);
  let num = 0;
  let sourceVar = 0;
  let targetVar = 0;
  for (let i = 0; i < sourceVals.length; i += 1) {
    const ds = sourceVals[i]! - sourceMean;
    const dt = targetVals[i]! - targetMean;
    num += ds * dt;
    sourceVar += ds * ds;
    targetVar += dt * dt;
  }
  const denom = Math.sqrt(sourceVar * targetVar);
  if (denom < 1e-6) return 0;
  return num / denom;
}

/**
 * Match local patches from the source into the result and compare horizontal and vertical
 * scale. A non-uniform squeeze shows up as scaleX / scaleY away from 1.
 */
export async function measureScaleMatch(
  sourceBytes: Uint8Array,
  resultBytes: Uint8Array,
): Promise<ScaleMatch> {
  const source = (await decodePhoto(sourceBytes)).raster;
  const target = (await decodePhoto(resultBytes)).raster;
  const radius = 6;
  const points: Array<{ sx: number; sy: number; tx: number; ty: number }> = [];
  const cols = 6;
  const rows = 5;
  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      const sx = Math.round((col * source.width) / (cols + 1));
      const sy = Math.round((row * source.height) / (rows + 1));
      let variance = 0;
      let mean = 0;
      let count = 0;
      for (let y = -radius; y <= radius; y += 2) {
        for (let x = -radius; x <= radius; x += 2) {
          mean += grayAt(source, sx + x, sy + y);
          count += 1;
        }
      }
      mean /= count;
      for (let y = -radius; y <= radius; y += 2) {
        for (let x = -radius; x <= radius; x += 2) {
          const d = grayAt(source, sx + x, sy + y) - mean;
          variance += d * d;
        }
      }
      if (variance / count < 18) continue;
      const guessX = Math.round((sx * target.width) / source.width);
      const guessY = Math.round((sy * target.height) / source.height);
      let best = -1;
      let bestX = guessX;
      let bestY = guessY;
      const search = 22;
      for (let ty = guessY - search; ty <= guessY + search; ty += 2) {
        for (let tx = guessX - search; tx <= guessX + search; tx += 2) {
          const score = patchScore(source, target, sx, sy, tx, ty, radius);
          if (score > best) {
            best = score;
            bestX = tx;
            bestY = ty;
          }
        }
      }
      if (best >= 0.55) points.push({ sx, sy, tx: bestX, ty: bestY });
    }
  }

  const scaleXs: number[] = [];
  const scaleYs: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const a = points[i]!;
      const b = points[j]!;
      const dsx = b.sx - a.sx;
      const dsy = b.sy - a.sy;
      if (Math.abs(dsx) >= 24) scaleXs.push((b.tx - a.tx) / dsx);
      if (Math.abs(dsy) >= 24) scaleYs.push((b.ty - a.ty) / dsy);
    }
  }
  const median = (values: number[]) => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  };
  const scaleX = median(scaleXs);
  const scaleY = median(scaleYs);
  const anisotropy = scaleY === 0 ? Number.POSITIVE_INFINITY : Math.abs(scaleX / scaleY - 1);
  return {
    samples: points.length,
    scaleX,
    scaleY,
    anisotropy,
    proportionsPreserved: points.length >= 4 && anisotropy <= 0.04,
  };
}
