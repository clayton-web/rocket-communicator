import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { enhancePhoto } from './enhance.js';
import { PhotoEnhanceError, type EnhanceOptions, type EnhanceResult } from './types.js';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Read `inputPath`, write a new file at `outputPath`, and leave the original bytes unchanged.
 * Refuses to write over the input path.
 */
export async function enhancePhotoFile(
  inputPath: string,
  outputPath: string,
  options: EnhanceOptions = {},
): Promise<EnhanceResult & { inputSha256: string; outputSha256: string }> {
  const inputResolved = resolve(inputPath);
  const outputResolved = resolve(outputPath);
  if (inputResolved === outputResolved) {
    throw new PhotoEnhanceError('same_path', 'The enhanced photo must be written to a new file.');
  }
  const original = new Uint8Array(await readFile(inputResolved));
  const before = sha256(original);
  const result = await enhancePhoto(original, options);
  await writeFile(outputResolved, result.bytes);
  const after = sha256(new Uint8Array(await readFile(inputResolved)));
  if (after !== before) {
    throw new PhotoEnhanceError('same_path', 'The original photo changed during enhancement.');
  }
  return { ...result, inputSha256: before, outputSha256: sha256(result.bytes) };
}
