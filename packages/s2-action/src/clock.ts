import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Wall clock, unless the run directory contains an integer `clock` file. */
export function readClock(runDir: string, fallback = Date.now()): number {
  const file = path.join(runDir, 'clock');
  if (!existsSync(file)) return fallback;
  const value = Number(readFileSync(file, 'utf8').trim());
  return Number.isSafeInteger(value) ? value : fallback;
}
