import sharp from 'sharp';

import { DEFAULT_MAX_INPUT_BYTES, DEFAULT_MAX_PIXELS } from './limits.js';
import { PhotoEnhanceError, type OutputFormat } from './types.js';
import type { Raster } from './raster.js';

export function detectFormat(bytes: Uint8Array): OutputFormat | 'heic' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'heic';
  }
  return null;
}

export async function decodePhoto(
  bytes: Uint8Array,
): Promise<{ raster: Raster; format: OutputFormat }> {
  if (bytes.length === 0) throw new PhotoEnhanceError('empty', 'The photo is empty.');
  if (bytes.length > DEFAULT_MAX_INPUT_BYTES) {
    throw new PhotoEnhanceError('too_large', 'The photo is larger than 4 MB.');
  }
  const format = detectFormat(bytes);
  if (format === null) {
    throw new PhotoEnhanceError('unsupported', 'Only JPEG, PNG, and WebP photos are supported.');
  }
  if (format === 'heic') {
    throw new PhotoEnhanceError(
      'unsupported',
      'HEIC photos are accepted by Rocket Core storage, but this enhancer currently decodes JPEG, PNG, and WebP.',
    );
  }
  try {
    const image = sharp(bytes, {
      failOn: 'truncated',
      limitInputPixels: DEFAULT_MAX_PIXELS,
    }).rotate();
    const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) {
      throw new PhotoEnhanceError('decode_failed', 'The photo could not be decoded as RGB.');
    }
    return {
      raster: { width: info.width, height: info.height, data: new Uint8Array(data) },
      format,
    };
  } catch (error) {
    if (error instanceof PhotoEnhanceError) throw error;
    throw new PhotoEnhanceError('decode_failed', 'The photo could not be decoded.');
  }
}

export async function encodePhoto(
  raster: Raster,
  format: OutputFormat,
  jpegQuality: number,
  maxBytes: number,
  maxLongEdge: number | null,
): Promise<{ bytes: Uint8Array; raster: Raster; uniformScale: number }> {
  let current = raster;
  let scale = 1;
  if (maxLongEdge !== null && Math.max(current.width, current.height) > maxLongEdge) {
    const next = Math.max(1, maxLongEdge / Math.max(current.width, current.height));
    current = await resizeUniform(current, next);
    scale *= next;
  }

  let quality = jpegQuality;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const bytes = await encodeOnce(current, format, quality);
    if (bytes.length <= maxBytes) {
      return { bytes, raster: current, uniformScale: scale };
    }
    if (format === 'jpeg' || format === 'webp') {
      quality = Math.max(60, quality - 6);
      if (quality === 60 && attempt > 2) {
        current = await resizeUniform(current, 0.9);
        scale *= 0.9;
      }
    } else {
      current = await resizeUniform(current, 0.9);
      scale *= 0.9;
    }
  }
  throw new PhotoEnhanceError(
    'too_large',
    'The enhanced photo could not be kept within the size limit.',
  );
}

async function encodeOnce(
  raster: Raster,
  format: OutputFormat,
  quality: number,
): Promise<Uint8Array> {
  const image = sharp(raster.data, {
    raw: { width: raster.width, height: raster.height, channels: 3 },
  });
  if (format === 'png') return new Uint8Array(await image.png().toBuffer());
  if (format === 'webp') return new Uint8Array(await image.webp({ quality }).toBuffer());
  return new Uint8Array(await image.jpeg({ quality, mozjpeg: true }).toBuffer());
}

async function resizeUniform(raster: Raster, scale: number): Promise<Raster> {
  const width = Math.max(1, Math.round(raster.width * scale));
  const height = Math.max(1, Math.round(raster.height * scale));
  const { data, info } = await sharp(raster.data, {
    raw: { width: raster.width, height: raster.height, channels: 3 },
  })
    .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

export function contentTypeFor(format: OutputFormat): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (format === 'png') return 'image/png';
  if (format === 'webp') return 'image/webp';
  return 'image/jpeg';
}
