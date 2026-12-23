import type { EnhanceLimits, GeometryDecision } from './types.js';
import {
  centerCropTo,
  downscaleForAnalysis,
  inscribedSize,
  luminance,
  rotateRaster,
  sampleBilinear,
  createRaster,
  type Raster,
} from './raster.js';

interface LineFit {
  readonly slope: number;
  readonly intercept: number;
  readonly count: number;
  readonly angleDeg: number;
}

interface EdgeSample {
  readonly x: number;
  readonly y: number;
  readonly angleDeg: number;
}

function collectVerticalEdges(raster: Raster): EdgeSample[] {
  const samples: EdgeSample[] = [];
  const { width, height, data } = raster;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const lum = (xx: number, yy: number) => {
        const o = (yy * width + xx) * 3;
        return luminance(data[o]!, data[o + 1]!, data[o + 2]!);
      };
      const gx =
        -lum(x - 1, y - 1) +
        lum(x + 1, y - 1) -
        2 * lum(x - 1, y) +
        2 * lum(x + 1, y) -
        lum(x - 1, y + 1) +
        lum(x + 1, y + 1);
      const gy =
        -lum(x - 1, y - 1) -
        2 * lum(x, y - 1) -
        lum(x + 1, y - 1) +
        lum(x - 1, y + 1) +
        2 * lum(x, y + 1) +
        lum(x + 1, y + 1);
      const mag = Math.hypot(gx, gy);
      if (mag < 48) continue;
      if (Math.abs(gx) < Math.abs(gy) * 1.35) continue;
      let angleDeg = (Math.atan2(gy, gx) * 180) / Math.PI;
      if (angleDeg > 90) angleDeg -= 180;
      if (angleDeg < -90) angleDeg += 180;
      if (Math.abs(angleDeg) > 18) continue;
      samples.push({ x, y, angleDeg });
    }
  }
  return samples;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  if (sorted.length % 2 === 0) return (sorted[mid - 1]! + sorted[mid]!) / 2;
  return sorted[mid]!;
}

function iqr(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 4) return 99;
  const q1 = sorted[Math.floor(sorted.length * 0.25)]!;
  const q3 = sorted[Math.floor(sorted.length * 0.75)]!;
  return q3 - q1;
}

function fitLine(samples: readonly EdgeSample[]): LineFit | null {
  if (samples.length < 24) return null;
  let sumY = 0;
  let sumX = 0;
  let sumYY = 0;
  let sumXY = 0;
  for (const sample of samples) {
    sumY += sample.y;
    sumX += sample.x;
    sumYY += sample.y * sample.y;
    sumXY += sample.x * sample.y;
  }
  const n = samples.length;
  const denom = n * sumYY - sumY * sumY;
  if (Math.abs(denom) < 1e-6) return null;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumX - slope * sumY) / n;
  const angleDeg = (Math.atan(slope) * 180) / Math.PI;
  return { slope, intercept, count: n, angleDeg };
}

export function estimateStraighten(
  raster: Raster,
  limits: EnhanceLimits,
): GeometryDecision & { rotateDegrees: number } {
  const analysis = downscaleForAnalysis(raster, 640);
  const samples = collectVerticalEdges(analysis);
  if (samples.length < 80) {
    return {
      applied: false,
      reason: 'too_few_vertical_edges',
      rotateDegrees: 0,
    };
  }
  const angles = samples.map((sample) => sample.angleDeg);
  const spread = iqr(angles);
  if (spread > 3.2) {
    return {
      applied: false,
      reason: 'vertical_edges_disagree',
      rotateDegrees: 0,
    };
  }
  const tilt = median(angles);
  if (Math.abs(tilt) < 0.35) {
    return {
      applied: false,
      reason: 'already_level',
      degrees: tilt,
      rotateDegrees: 0,
    };
  }
  if (Math.abs(tilt) > limits.maxStraightenDegrees) {
    return {
      applied: false,
      reason: 'tilt_exceeds_bound',
      degrees: tilt,
      rotateDegrees: 0,
    };
  }
  return {
    applied: true,
    reason: 'median_vertical_tilt',
    degrees: tilt,
    rotateDegrees: -tilt,
  };
}

export function applyStraighten(
  raster: Raster,
  rotateDegrees: number,
): { raster: Raster; pixelsRemoved: number } {
  const rotated = rotateRaster(raster, rotateDegrees);
  const inscribed = inscribedSize(raster.width, raster.height, rotateDegrees);
  const cropped = centerCropTo(
    rotated,
    Math.min(inscribed.width, rotated.width),
    Math.min(inscribed.height, rotated.height),
  );
  return cropped;
}

function solveHomography(
  src: ReadonlyArray<readonly [number, number]>,
  dst: ReadonlyArray<readonly [number, number]>,
): number[] | null {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = src[i]!;
    const [u, v] = dst[i]!;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-9) return null;
    if (pivot !== col) {
      const tmp = a[col]!;
      a[col] = a[pivot]!;
      a[pivot] = tmp;
      const tb = b[col]!;
      b[col] = b[pivot]!;
      b[pivot] = tb;
    }
    const div = a[col]![col]!;
    for (let j = col; j < n; j += 1) a[col]![j] = a[col]![j]! / div;
    b[col] = b[col]! / div;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row]![col]!;
      for (let j = col; j < n; j += 1) a[row]![j] = a[row]![j]! - factor * a[col]![j]!;
      b[row] = b[row]! - factor * b[col]!;
    }
  }
  return [...b, 1];
}

function applyHomography(h: readonly number[], x: number, y: number): [number, number] {
  const denom = h[6]! * x + h[7]! * y + h[8]!;
  return [(h[0]! * x + h[1]! * y + h[2]!) / denom, (h[3]! * x + h[4]! * y + h[5]!) / denom];
}

export function estimatePerspective(
  raster: Raster,
  limits: EnhanceLimits,
): GeometryDecision & {
  srcQuad?: ReadonlyArray<readonly [number, number]>;
  dstQuad?: ReadonlyArray<readonly [number, number]>;
} {
  const analysis = downscaleForAnalysis(raster, 640);
  const samples = collectVerticalEdges(analysis);
  const left = samples.filter((sample) => sample.x < analysis.width * 0.38);
  const right = samples.filter((sample) => sample.x > analysis.width * 0.62);
  const leftFit = fitLine(left);
  const rightFit = fitLine(right);
  if (!leftFit || !rightFit) {
    return { applied: false, reason: 'side_lines_unreliable' };
  }
  const slopeDelta = Math.abs(leftFit.angleDeg - rightFit.angleDeg);
  if (slopeDelta < 1.1) {
    return { applied: false, reason: 'no_keystone', degrees: slopeDelta };
  }
  // A large disagreement is treated as unreliable rather than corrected aggressively.
  if (slopeDelta > 4) {
    return { applied: false, reason: 'keystone_exceeds_bound', degrees: slopeDelta };
  }
  if (Math.abs(leftFit.angleDeg) > limits.maxStraightenDegrees + 2) {
    return { applied: false, reason: 'left_line_exceeds_bound' };
  }
  if (Math.abs(rightFit.angleDeg) > limits.maxStraightenDegrees + 2) {
    return { applied: false, reason: 'right_line_exceeds_bound' };
  }

  const scaleX = raster.width / analysis.width;
  const scaleY = raster.height / analysis.height;
  const lineX = (fit: LineFit, y: number) => (fit.slope * (y / scaleY) + fit.intercept) * scaleX;
  const topY = 0;
  const botY = raster.height - 1;
  const srcQuad: Array<readonly [number, number]> = [
    [lineX(leftFit, topY), topY],
    [lineX(rightFit, topY), topY],
    [lineX(rightFit, botY), botY],
    [lineX(leftFit, botY), botY],
  ];
  const leftX = (lineX(leftFit, topY) + lineX(leftFit, botY)) / 2;
  const rightX = (lineX(rightFit, topY) + lineX(rightFit, botY)) / 2;
  if (!(rightX - leftX > raster.width * 0.35)) {
    return { applied: false, reason: 'side_lines_too_close' };
  }
  const dstQuad: Array<readonly [number, number]> = [
    [leftX, topY],
    [rightX, topY],
    [rightX, botY],
    [leftX, botY],
  ];
  const maxShift = raster.width * limits.maxPerspectiveShiftFraction;
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(srcQuad[i]![0] - dstQuad[i]![0]) > maxShift) {
      return { applied: false, reason: 'keystone_exceeds_bound' };
    }
  }
  return {
    applied: true,
    reason: 'bounded_side_line_keystone',
    degrees: slopeDelta,
    srcQuad,
    dstQuad,
  };
}

export function applyPerspective(
  raster: Raster,
  srcQuad: ReadonlyArray<readonly [number, number]>,
  dstQuad: ReadonlyArray<readonly [number, number]>,
): Raster {
  // Map destination pixels back to the source quad.
  const inverse = solveHomography(dstQuad, srcQuad);
  if (!inverse) return raster;
  const out = createRaster(raster.width, raster.height);
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      const [sx, sy] = applyHomography(inverse, x, y);
      sampleBilinear(raster, sx, sy, out.data, (y * raster.width + x) * 3);
    }
  }
  return out;
}
