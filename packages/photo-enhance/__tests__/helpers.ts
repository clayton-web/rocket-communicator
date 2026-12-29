import sharp from 'sharp';

export async function jpegFromRgb(
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number],
): Promise<Uint8Array> {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const o = (y * width + x) * 3;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
    }
  }
  return new Uint8Array(
    await sharp(data, { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer(),
  );
}

export async function decodeSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const meta = await sharp(bytes).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

/** Room-like frame: floor, walls, a window, and strong vertical edges. */
export async function syntheticRoom(
  width = 640,
  height = 480,
  tiltDegrees = 0,
): Promise<Uint8Array> {
  const upright = await jpegFromRgb(width, height, (x, y) => {
    if (y > height * 0.72) return [150, 112, 72];
    if (x > width * 0.18 && x < width * 0.42 && y > height * 0.18 && y < height * 0.48) {
      return [210, 220, 230];
    }
    if (Math.abs(x - width * 0.18) < 2 || Math.abs(x - width * 0.82) < 2) return [40, 40, 42];
    if (Math.abs(x - width * 0.5) < 1) return [70, 68, 64];
    const shade = 168 + Math.round(12 * Math.sin(x / 40));
    return [shade, shade - 6, shade - 14];
  });
  if (tiltDegrees === 0) return upright;
  const rotated = await sharp(upright)
    .rotate(tiltDegrees, { background: { r: 20, g: 20, b: 20 } })
    .jpeg({ quality: 95 })
    .toBuffer();
  return new Uint8Array(rotated);
}

export async function circlePhoto(width = 400, height = 400): Promise<Uint8Array> {
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.28;
  return jpegFromRgb(width, height, (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    if (Math.abs(d - radius) < 3) return [20, 20, 20];
    if (d < radius) return [40, 90, 180];
    const grain = ((x * 13 + y * 7) % 17) - 8;
    return [210 + grain, 208 + grain, 200 + grain];
  });
}

export async function circleBounds(
  bytes: Uint8Array,
): Promise<{ width: number; height: number; ratio: number }> {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let minX = info.width;
  let minY = info.height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const o = (y * info.width + x) * 3;
      if (data[o]! < 80 && data[o + 2]! > 120) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  return { width, height, ratio: width / Math.max(1, height) };
}
