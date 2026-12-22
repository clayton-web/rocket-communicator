export interface Raster {
  width: number;
  height: number;
  /** RGB, 3 bytes per pixel. */
  data: Uint8Array;
}

export function createRaster(width: number, height: number, fill = 0): Raster {
  const data = new Uint8Array(width * height * 3);
  if (fill !== 0) data.fill(fill);
  return { width, height, data };
}

export function cloneRaster(src: Raster): Raster {
  return { width: src.width, height: src.height, data: new Uint8Array(src.data) };
}

export function pixelIndex(raster: Raster, x: number, y: number): number {
  return (y * raster.width + x) * 3;
}

export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function clampByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

export function cropRaster(
  src: Raster,
  left: number,
  top: number,
  width: number,
  height: number,
): Raster {
  const out = createRaster(width, height);
  for (let y = 0; y < height; y += 1) {
    const srcRow = ((top + y) * src.width + left) * 3;
    const dstRow = y * width * 3;
    out.data.set(src.data.subarray(srcRow, srcRow + width * 3), dstRow);
  }
  return out;
}

export function padRaster(
  src: Raster,
  width: number,
  height: number,
  fill: readonly [number, number, number],
): Raster {
  const out = createRaster(width, height);
  for (let i = 0; i < out.data.length; i += 3) {
    out.data[i] = fill[0];
    out.data[i + 1] = fill[1];
    out.data[i + 2] = fill[2];
  }
  const left = Math.floor((width - src.width) / 2);
  const top = Math.floor((height - src.height) / 2);
  for (let y = 0; y < src.height; y += 1) {
    const srcRow = y * src.width * 3;
    const dstRow = ((top + y) * width + left) * 3;
    out.data.set(src.data.subarray(srcRow, srcRow + src.width * 3), dstRow);
  }
  return out;
}

/** Uniform nearest-neighbour downscale used only for analysis, never for the delivered photo. */
export function downscaleForAnalysis(src: Raster, maxLongEdge: number): Raster {
  const longEdge = Math.max(src.width, src.height);
  if (longEdge <= maxLongEdge) return src;
  const scale = maxLongEdge / longEdge;
  const width = Math.max(1, Math.round(src.width * scale));
  const height = Math.max(1, Math.round(src.height * scale));
  const out = createRaster(width, height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(src.height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(src.width - 1, Math.floor((x + 0.5) / scale));
      const si = (sy * src.width + sx) * 3;
      const di = (y * width + x) * 3;
      out.data[di] = src.data[si]!;
      out.data[di + 1] = src.data[si + 1]!;
      out.data[di + 2] = src.data[si + 2]!;
    }
  }
  return out;
}

export function rotateRaster(src: Raster, degrees: number): Raster {
  if (Math.abs(degrees) < 1e-6) return cloneRaster(src);
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const width = Math.max(1, Math.ceil(Math.abs(src.width * cos) + Math.abs(src.height * sin)));
  const height = Math.max(1, Math.ceil(Math.abs(src.width * sin) + Math.abs(src.height * cos)));
  const out = createRaster(width, height);
  const cx = (src.width - 1) / 2;
  const cy = (src.height - 1) / 2;
  const ox = (width - 1) / 2;
  const oy = (height - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - ox;
      const dy = y - oy;
      const sx = cos * dx + sin * dy + cx;
      const sy = -sin * dx + cos * dy + cy;
      sampleBilinear(src, sx, sy, out.data, (y * width + x) * 3);
    }
  }
  return out;
}

export function sampleBilinear(
  src: Raster,
  x: number,
  y: number,
  dest: Uint8Array,
  destIndex: number,
): void {
  if (x < 0 || y < 0 || x > src.width - 1 || y > src.height - 1) {
    const cx = Math.min(src.width - 1, Math.max(0, x));
    const cy = Math.min(src.height - 1, Math.max(0, y));
    if (cx !== x || cy !== y) {
      sampleBilinear(src, cx, cy, dest, destIndex);
      return;
    }
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(src.width - 1, x0 + 1);
  const y1 = Math.min(src.height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  for (let c = 0; c < 3; c += 1) {
    const p00 = src.data[(y0 * src.width + x0) * 3 + c]!;
    const p10 = src.data[(y0 * src.width + x1) * 3 + c]!;
    const p01 = src.data[(y1 * src.width + x0) * 3 + c]!;
    const p11 = src.data[(y1 * src.width + x1) * 3 + c]!;
    const top = p00 + (p10 - p00) * tx;
    const bot = p01 + (p11 - p01) * tx;
    dest[destIndex + c] = clampByte(top + (bot - top) * ty);
  }
}

/**
 * Largest axis-aligned rectangle that fits inside a rectangle rotated by `degrees`.
 * Used after straightening so black corners are removed with a uniform crop.
 */
export function inscribedSize(
  width: number,
  height: number,
  degrees: number,
): { width: number; height: number } {
  const angle = (Math.abs(degrees) * Math.PI) / 180;
  if (angle < 1e-6) return { width, height };
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const longSide = Math.max(width, height);
  const shortSide = Math.min(width, height);
  let cropW: number;
  let cropH: number;
  if (shortSide <= 2 * sin * cos * longSide || Math.abs(sin - cos) < 1e-6) {
    const half = 0.5 * shortSide;
    if (width >= height) {
      cropW = half / sin;
      cropH = half / cos;
    } else {
      cropW = half / cos;
      cropH = half / sin;
    }
  } else {
    const cos2 = cos * cos - sin * sin;
    cropW = (width * cos - height * sin) / cos2;
    cropH = (height * cos - width * sin) / cos2;
  }
  return {
    width: Math.max(1, Math.min(width, Math.floor(cropW))),
    height: Math.max(1, Math.min(height, Math.floor(cropH))),
  };
}

export function centerCropTo(
  src: Raster,
  width: number,
  height: number,
): { raster: Raster; pixelsRemoved: number } {
  const cropW = Math.min(src.width, width);
  const cropH = Math.min(src.height, height);
  const left = Math.floor((src.width - cropW) / 2);
  const top = Math.floor((src.height - cropH) / 2);
  const raster = cropRaster(src, left, top, cropW, cropH);
  return {
    raster,
    pixelsRemoved: src.width * src.height - cropW * cropH,
  };
}
