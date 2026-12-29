/**
 * Evaluate the built enhancer. Reads photos from PHOTO_EVAL_INPUT_DIR and writes
 * outputs plus report.json to PHOTO_EVAL_OUTPUT_DIR. Does not modify source files.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import sharp from 'sharp';

import { enhancePhoto, enhancePhotos, measureScaleMatch } from '../dist/index.js';

const inputDir = process.env.PHOTO_EVAL_INPUT_DIR;
const outputDir = process.env.PHOTO_EVAL_OUTPUT_DIR;
if (!inputDir || !outputDir) {
  throw new Error('Set PHOTO_EVAL_INPUT_DIR and PHOTO_EVAL_OUTPUT_DIR.');
}

await mkdir(outputDir, { recursive: true });
const names = (await readdir(inputDir)).filter((name) => /\.(jpe?g|png|webp)$/i.test(name)).sort();

async function sideBySide(leftPath, rightBytes, outPath) {
  const left = sharp(leftPath).rotate();
  const right = sharp(rightBytes).rotate();
  const leftMeta = await left.metadata();
  const rightMeta = await right.metadata();
  const height = 720;
  const leftBuf = await left.resize({ height }).jpeg({ quality: 86 }).toBuffer();
  const rightBuf = await right.resize({ height }).jpeg({ quality: 86 }).toBuffer();
  const leftW = Math.round(((leftMeta.width ?? 1) * height) / (leftMeta.height ?? 1));
  const rightW = Math.round(((rightMeta.width ?? 1) * height) / (rightMeta.height ?? 1));
  await sharp({
    create: {
      width: leftW + rightW + 16,
      height,
      channels: 3,
      background: { r: 24, g: 24, b: 24 },
    },
  })
    .composite([
      { input: leftBuf, left: 0, top: 0 },
      { input: rightBuf, left: leftW + 16, top: 0 },
    ])
    .jpeg({ quality: 86 })
    .toFile(outPath);
}

const rows = [];
const batchItems = [];
for (const name of names) {
  const sourcePath = join(inputDir, name);
  const bytes = new Uint8Array(await readFile(sourcePath));
  const before = Buffer.from(bytes).toString('hex');
  const started = Date.now();
  const result = await enhancePhoto(bytes, { outputAspect: 'original' });
  const elapsed = Date.now() - started;
  const after = Buffer.from(await readFile(sourcePath)).toString('hex');
  const outName = name.replace(/\.[^.]+$/, '') + '-enhanced.jpg';
  await writeFile(join(outputDir, name.replace(/\.[^.]+$/, '') + '-before.jpg'), bytes);
  await writeFile(join(outputDir, outName), result.bytes);
  await sideBySide(
    sourcePath,
    result.bytes,
    join(outputDir, name.replace(/\.[^.]+$/, '') + '-side-by-side.jpg'),
  );
  const match = await measureScaleMatch(bytes, result.bytes);
  const requested = await enhancePhoto(bytes, { outputAspect: '4:3' });
  rows.push({
    name,
    sourceBytes: bytes.length,
    originalUnchanged: before === after,
    durationMs: elapsed,
    reportDurationMs: result.report.durationMs,
    source: { width: result.report.sourceWidth, height: result.report.sourceHeight },
    output: {
      width: result.report.width,
      height: result.report.height,
      aspectRatio: Number(result.report.aspectRatio.toFixed(4)),
      bytes: result.bytes.length,
    },
    requestedFourThree: {
      width: requested.report.width,
      height: requested.report.height,
      aspectRatio: Number(requested.report.aspectRatio.toFixed(4)),
      crop: requested.report.crop,
    },
    straighten: result.report.straighten,
    perspective: result.report.perspective,
    crop: result.report.crop,
    tone: result.report.tone,
    proportions: match,
  });
  batchItems.push({ id: name, bytes, fileName: name });
}

const batchStarted = Date.now();
const batch = await enhancePhotos(batchItems, { outputAspect: 'original' });
const batchMs = Date.now() - batchStarted;

const comparison = process.env.PHOTO_EVAL_COMPARE_OUTPUT;
const comparisonSource = process.env.PHOTO_EVAL_COMPARE_SOURCE;
if (comparison && comparisonSource) {
  const enhanced = rows.find((row) => row.name === basename(comparisonSource));
  if (enhanced) {
    const enhancedBytes = await readFile(
      join(outputDir, enhanced.name.replace(/\.[^.]+$/, '') + '-enhanced.jpg'),
    );
    await sideBySide(
      comparison,
      enhancedBytes,
      join(outputDir, 'research-output-vs-conventional.jpg'),
    );
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  batch: {
    count: batch.length,
    ok: batch.filter((item) => item.ok).length,
    durationMs: batchMs,
  },
  images: rows,
};
await writeFile(join(outputDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
