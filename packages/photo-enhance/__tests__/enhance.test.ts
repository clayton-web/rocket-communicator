import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { enhancePhoto, enhancePhotoFile, enhancePhotos, measureScaleMatch } from '../src/index.js';
import { circleBounds, circlePhoto, decodeSize, jpegFromRgb, syntheticRoom } from './helpers.js';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('conventional photo enhancement', () => {
  it('keeps the original aspect ratio and does not squeeze a circle', async () => {
    const source = await circlePhoto(480, 360);
    const result = await enhancePhoto(source, { outputAspect: 'original', straighten: false });
    const size = await decodeSize(result.bytes);
    expect(size.width / size.height).toBeCloseTo(480 / 360, 2);
    const bounds = await circleBounds(result.bytes);
    expect(bounds.ratio).toBeGreaterThan(0.96);
    expect(bounds.ratio).toBeLessThan(1.04);
    const match = await measureScaleMatch(source, result.bytes);
    expect(match.proportionsPreserved).toBe(true);
    expect(match.anisotropy).toBeLessThan(0.04);
  });

  it('crops to a requested ratio without changing proportions', async () => {
    const source = await circlePhoto(500, 400);
    const result = await enhancePhoto(source, {
      outputAspect: '4:3',
      straighten: false,
      perspective: false,
    });
    const size = await decodeSize(result.bytes);
    expect(size.width / size.height).toBeCloseTo(4 / 3, 2);
    expect(result.report.crop.mode).toBe('crop');
    const bounds = await circleBounds(result.bytes);
    expect(Math.abs(bounds.ratio - 1)).toBeLessThan(0.05);
  });

  it('pads only when padding is explicitly requested', async () => {
    const source = await jpegFromRgb(320, 320, () => [120, 130, 140]);
    const cropped = await enhancePhoto(source, {
      outputAspect: '16:9',
      straighten: false,
      perspective: false,
      strength: 0,
    });
    const padded = await enhancePhoto(source, {
      outputAspect: '16:9',
      fit: 'pad',
      straighten: false,
      perspective: false,
      strength: 0,
    });
    const cropSize = await decodeSize(cropped.bytes);
    const padSize = await decodeSize(padded.bytes);
    expect(cropSize.width / cropSize.height).toBeCloseTo(16 / 9, 2);
    expect(padSize.width / padSize.height).toBeCloseTo(16 / 9, 2);
    expect(cropped.report.crop.mode).toBe('crop');
    expect(padded.report.crop.mode).toBe('pad');
    expect(padSize.width).toBeGreaterThanOrEqual(cropSize.width);
  });

  it('leaves the original file bytes unchanged and writes a new file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'photo-enhance-'));
    const inputPath = join(dir, 'original.jpg');
    const outputPath = join(dir, 'enhanced.jpg');
    const source = await syntheticRoom();
    await writeFile(inputPath, source);
    const before = sha(new Uint8Array(await readFile(inputPath)));
    const result = await enhancePhotoFile(inputPath, outputPath);
    const after = sha(new Uint8Array(await readFile(inputPath)));
    expect(after).toBe(before);
    expect(result.inputSha256).toBe(before);
    const written = new Uint8Array(await readFile(outputPath));
    expect(sha(written)).toBe(result.outputSha256);
    expect(sha(written)).not.toBe(before);
    await expect(enhancePhotoFile(inputPath, inputPath)).rejects.toThrow(/new file/);
  });

  it('does not mutate the caller buffer', async () => {
    const source = await syntheticRoom(320, 240);
    const copy = new Uint8Array(source);
    await enhancePhoto(source, { straighten: false });
    expect(sha(source)).toBe(sha(copy));
  });

  it('enhances a batch and keeps per-item failures separate', async () => {
    const good = await syntheticRoom(320, 240);
    const results = await enhancePhotos(
      [
        { id: 'a', bytes: good },
        { id: 'b', bytes: new Uint8Array([1, 2, 3, 4]) },
        { id: 'c', bytes: good },
      ],
      { straighten: false, outputAspect: 'original' },
    );
    expect(results).toHaveLength(3);
    expect(results[0]?.ok).toBe(true);
    expect(results[1]?.ok).toBe(false);
    expect(results[2]?.ok).toBe(true);
  });

  it('straightens a modest tilt and skips when vertical lines are unreliable', async () => {
    const tilted = await syntheticRoom(640, 480, 3.5);
    const straightened = await enhancePhoto(tilted, {
      outputAspect: 'original',
      perspective: false,
      strength: 0,
    });
    expect(straightened.report.straighten.applied).toBe(true);
    expect(Math.abs(straightened.report.straighten.degrees ?? 0)).toBeGreaterThan(1.5);

    const noise = await jpegFromRgb(320, 240, (x, y) => {
      const v = (x * 17 + y * 31) % 255;
      return [v, 255 - v, (v * 3) % 255];
    });
    const skipped = await enhancePhoto(noise, { outputAspect: 'original', strength: 0 });
    expect(skipped.report.straighten.applied).toBe(false);

    const extreme = await syntheticRoom(640, 480, 11);
    const bounded = await enhancePhoto(extreme, {
      outputAspect: 'original',
      perspective: false,
      strength: 0,
      maxStraightenDegrees: 6,
    });
    expect(bounded.report.straighten.applied).toBe(false);
  });

  it('does not gray-world a saturated outdoor frame into a colour cast', async () => {
    const outdoor = await jpegFromRgb(320, 240, (x, y) => {
      if (y < 70) return [70, 140, 220];
      if (y > 150) return [40, 150, 55];
      if (x > 40 && x < 280 && y > 80 && y < 145) return [176, 176, 174];
      return [90, 160, 70];
    });
    const result = await enhancePhoto(outdoor, {
      straighten: false,
      perspective: false,
      strength: 0.7,
    });
    const [rGain, gGain, bGain] = result.report.tone.whiteBalanceGains;
    expect(Math.abs(gGain - 1)).toBeLessThan(0.08);
    expect(Math.abs(rGain - 1)).toBeLessThan(0.08);
    expect(Math.abs(bGain - 1)).toBeLessThan(0.08);
  });

  it('brightens a dark room within the strength limit', async () => {
    const dark = await jpegFromRgb(240, 180, () => [48, 46, 42]);
    const result = await enhancePhoto(dark, {
      straighten: false,
      perspective: false,
      strength: 0.7,
    });
    expect(result.report.tone.exposureGain).toBeGreaterThan(1);
    expect(result.report.tone.exposureGain).toBeLessThanOrEqual(1.45);
  });
});
